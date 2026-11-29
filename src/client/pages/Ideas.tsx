import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, ArrowRight, ExternalLink, FolderKanban, Lightbulb, ListPlus, MessageSquareQuote, MoreHorizontal, Pencil, Pin, PinOff, Plus, Rocket, Search, Sparkles, Tag as TagIcon, Trash2, Undo2, Users, Wand2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { type Idea, type IdeaStage, type IdeaStatus, type LabelRef, type Member, type Priority, PRIORITIES, PRIORITY_LABEL, api } from "../api";
import {
  AgentBadge,
  Avatar,
  Button,
  Chip,
  EmptyState,
  IconButton,
  LabelPicker,
  Markdown,
  MemberChip,
  Menu,
  Modal,
  ModalFooter,
  MultiSelect,
  PriorityIcon,
  StatusIcon,
  Tag,
  TopBar,
  assigneeOptions,
  canDelete,
  cx,
  findStatus,
  inputClass,
  statusOptions,
  timeAgo,
  useLabels,
  useMe,
  useMembers,
  useProjects,
  useStatuses,
} from "../components";
import { type EditorHandle, RichEditor } from "../editor";
import { LogRequestModal, RequestsSection, money } from "./Customers";
import { ProjectDot } from "./Layout";

type Tone = "gray" | "blue" | "green" | "amber" | "orange" | "red" | "violet" | "teal" | "pink";
const LABEL_TONE: Record<string, Tone> = {
  feature: "blue",
  improvement: "teal",
  ai: "violet",
  integration: "gray",
  analytics: "amber",
  marketing: "pink",
  sales: "orange",
  content: "green",
  pricing: "red",
  operations: "gray",
  research: "amber",
  ux: "teal",
};
const LABEL_NAME: Record<string, string> = {
  feature: "Feature",
  improvement: "Improvement",
  ai: "AI",
  integration: "Integration",
  analytics: "Analytics",
  marketing: "Marketing",
  sales: "Sales",
  content: "Content",
  pricing: "Pricing",
  operations: "Operations",
  research: "Research",
  ux: "UX",
};
const STATUS: Record<IdeaStatus, { label: string; tone: Tone }> = {
  new: { label: "New", tone: "gray" },
  exploring: { label: "Exploring", tone: "blue" },
  planned: { label: "Planned", tone: "violet" },
  converted: { label: "Task created", tone: "green" },
  parked: { label: "Parked", tone: "amber" },
};
const STAGE: Record<IdeaStage, { label: string; tone: Tone }> = {
  backlog: { label: "Backlog", tone: "gray" },
  live: { label: "Live", tone: "green" },
  archived: { label: "Archived", tone: "gray" },
};
type StageFilter = IdeaStage | "all";
type StatusFilter = "any" | IdeaStatus;

export function IdeaLabel({ label }: { label: string }) {
  return <Tag tone={LABEL_TONE[label] ?? "gray"}>{LABEL_NAME[label] ?? label}</Tag>;
}

/** Product ideas: log concepts, let AI label them and suggest an owner, filter, and convert to tasks. */
export function IdeasPage() {
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("idea");
  const labelsParam = params.get("labels");
  const labels = labelsParam ? labelsParam.split(",") : [];
  const stage = (params.get("stage") as StageFilter) || "backlog";
  const status = (params.get("status") as StatusFilter) || "any";
  const pinnedOnly = params.get("pinned") === "1";
  const owner = params.get("owner");
  const requestedOnly = params.get("requested") === "1";
  const sort = (params.get("sort") as "new" | "requests" | "mrr") || "new";
  const [q, setQ] = useState("");
  const [adding, setAdding] = useState(false);
  const [logging, setLogging] = useState(false);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string[] | null>(null);
  const [converting, setConverting] = useState<string[]>([]);
  const me = useMe().data?.member;
  const qc = useQueryClient();
  const bulk = useMutation({
    mutationFn: (b: { ids: string[]; action: string }) => api.post<{ count: number }>("/api/ideas/bulk", b),
    onSuccess: (_r, b) => {
      setChecked(new Set());
      if (b.action === "delete" && selectedId && b.ids.includes(selectedId)) setParam("idea", null);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ["ideas"] }),
  });
  const act = (ids: string[], action: string) =>
    action === "delete" ? setConfirmDelete(ids) : action === "convert" ? setConverting(ids) : bulk.mutate({ ids, action });
  const members = useMembers();
  const byId = new Map((members.data ?? []).map((m) => [m.id, m]));
  const ideas = useQuery({ queryKey: ["ideas"], queryFn: () => api.get<{ labels: string[]; ideas: Idea[] }>("/api/ideas") });
  const all = ideas.data?.ideas ?? [];
  const allLabels = ideas.data?.labels ?? [];
  const setParam = (k: string, v: string | null) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const byStatus = all.filter((i) => (stage === "all" || i.stage === stage) && (stage !== "backlog" || status === "any" || i.status === status));
  const stageCount = (st: IdeaStage) => all.filter((i) => i.stage === st).length;
  const text = q.trim().toLowerCase();
  const list = byStatus.filter(
    (i) =>
      (!requestedOnly || i.request_count > 0) &&
      (!pinnedOnly || !!i.pinned_at) &&
      (!labels.length || labels.every((l) => i.labels.includes(l))) &&
      (!owner || (owner === "none" ? !i.suggested_owner_id : i.suggested_owner_id === owner)) &&
      (!text || i.title.toLowerCase().includes(text) || i.body.toLowerCase().includes(text)),
  );
  if (sort === "requests") list.sort((a, b) => b.request_count - a.request_count || b.request_mrr - a.request_mrr);
  if (sort === "mrr") list.sort((a, b) => b.request_mrr - a.request_mrr || b.request_count - a.request_count);
  // Pinned ideas always come first.
  list.sort((a, b) => Number(!!b.pinned_at) - Number(!!a.pinned_at));
  const visibleChecked = list.filter((i) => checked.has(i.id)).map((i) => i.id);
  const toggleCheck = (id: string) =>
    setChecked((c) => {
      const n = new Set(c);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const labelCounts = new Map(allLabels.map((l) => [l, byStatus.filter((i) => i.labels.includes(l)).length]));
  const selected = all.find((i) => i.id === selectedId) ?? null;
  const ownerName = owner === "none" ? "No owner" : owner ? byId.get(owner)?.name : null;

  return (
    <div className="flex h-full flex-col">
      <TopBar
        crumbs={[{ label: "Ideas", icon: <Lightbulb size={15} className="text-ink-3" /> }]}
        actions={
          <>
            <Button onClick={() => setLogging(true)}>
              <MessageSquareQuote size={14} /> <span className="hidden sm:inline">Log customer request</span>
              <span className="sm:hidden">Request</span>
            </Button>
            <Button variant="primary" onClick={() => setAdding(true)}>
              <Plus size={15} /> New idea
            </Button>
          </>
        }
      />
      <ConvertIdeasModal
        ideas={all.filter((i) => converting.includes(i.id) && (converting.length === 1 || !i.task))}
        members={members.data ?? []}
        onClose={() => setConverting([])}
        onDone={() => setChecked(new Set())}
      />
      <LogRequestModal open={logging} onClose={() => setLogging(false)} onLogged={(id) => setParam("idea", id)} />
      <Modal open={!!confirmDelete} onClose={() => setConfirmDelete(null)} title={`Delete ${confirmDelete?.length === 1 ? "idea" : `${confirmDelete?.length} ideas`}?`}>
        <div className="space-y-2 px-4 py-4 text-[13px] text-ink-2">
          <ul className="max-h-48 list-disc overflow-auto pl-5">
            {all
              .filter((i) => confirmDelete?.includes(i.id))
              .map((i) => (
                <li key={i.id}>{i.title}</li>
              ))}
          </ul>
          <p>Their customer requests are deleted too. Tasks made from them stay. This can't be undone; archive instead if you might want them back.</p>
          {bulk.error && <p className="text-danger">{(bulk.error as Error).message}</p>}
        </div>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setConfirmDelete(null)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={bulk.isPending}
            onClick={() => bulk.mutate({ ids: confirmDelete!, action: "delete" }, { onSuccess: () => setConfirmDelete(null) })}
          >
            {bulk.isPending ? "Deleting…" : "Delete"}
          </Button>
        </ModalFooter>
      </Modal>
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="space-y-2 border-b border-line px-3 py-2 md:px-5">
            <div className="scroll-row flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg border border-line-strong bg-subtle p-0.5">
                {(
                  [
                    ["backlog", "Backlog"],
                    ["live", "Live"],
                    ["archived", "Archived"],
                    ["all", "All"],
                  ] as [StageFilter, string][]
                ).map(([v, label]) => (
                  <button
                    key={v}
                    aria-pressed={stage === v}
                    onClick={() => (setParam("stage", v === "backlog" ? null : v), setChecked(new Set()))}
                    className={cx("h-6 rounded-md px-2 text-[12px] font-medium", stage === v ? "bg-canvas text-ink shadow-btn" : "text-ink-3 hover:text-ink-2")}
                  >
                    {label}
                    {v !== "all" && <span className="ml-1 tabular-nums text-ink-3">{stageCount(v)}</span>}
                  </button>
                ))}
              </div>
              {stage === "backlog" && (
                <Menu
                  label="Filter by progress"
                  width="w-48"
                  value={status}
                  onChange={(v) => setParam("status", v === "any" ? null : v)}
                  options={[
                    { value: "any", label: "Any progress" },
                    ...(["new", "exploring", "planned", "converted"] as IdeaStatus[]).map((v) => ({ value: v, label: STATUS[v].label })),
                  ]}
                  trigger={
                    <span className={cx("inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium", status !== "any" ? "border-accent/30 bg-accent-soft text-accent" : "border-line-strong bg-canvas text-ink-2 shadow-btn hover:bg-hover")}>
                      {status === "any" ? "Progress" : `Progress: ${STATUS[status].label}`}
                    </span>
                  }
                />
              )}
              <button
                aria-pressed={pinnedOnly}
                onClick={() => setParam("pinned", pinnedOnly ? null : "1")}
                className={cx(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium",
                  pinnedOnly ? "border-[#e5a00d]/40 bg-[#fff8e6] text-[#a86f00] dark:bg-[#e5a00d]/10 dark:text-[#f0b93a]" : "border-line-strong bg-canvas text-ink-2 shadow-btn hover:bg-hover",
                )}
              >
                <Pin size={13} /> Pinned
              </button>
              <label className="flex h-7 w-52 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-2 text-[12px] focus-within:border-accent/50">
                <Search size={13} className="shrink-0 text-ink-3" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ideas" aria-label="Search ideas" className="w-full min-w-0 bg-transparent outline-none placeholder:text-ink-3" />
              </label>
              <Menu
                searchable
                label="Filter by suggested owner"
                trigger={
                  <span className={cx("inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium", owner ? "border-accent/30 bg-accent-soft text-accent" : "border-line-strong bg-canvas text-ink-2 shadow-btn hover:bg-hover")}>
                    {ownerName ? `Owner: ${ownerName}` : "Suggested owner"}
                  </span>
                }
                value={owner ?? "any"}
                onChange={(v) => setParam("owner", v === "any" ? null : v)}
                options={[{ value: "any", label: "Anyone" }, ...assigneeOptions(members.data).map((o) => (o.value === "none" ? { ...o, label: "No owner" } : o))]}
              />
              <button
                aria-pressed={requestedOnly}
                onClick={() => setParam("requested", requestedOnly ? null : "1")}
                className={cx(
                  "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2 text-[12px] font-medium",
                  requestedOnly ? "border-accent/30 bg-accent-soft text-accent" : "border-line-strong bg-canvas text-ink-2 shadow-btn hover:bg-hover",
                )}
              >
                <Users size={13} /> Requested by customers
              </button>
              <Menu
                label="Sort ideas"
                align="right"
                width="w-52"
                trigger={
                  <span className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line-strong bg-canvas px-2 text-[12px] font-medium text-ink-2 shadow-btn hover:bg-hover">
                    {sort === "requests" ? "Most requested" : sort === "mrr" ? "Most MRR asking" : "Newest"}
                  </span>
                }
                value={sort}
                onChange={(v) => setParam("sort", v === "new" ? null : v)}
                options={[
                  { value: "new", label: "Newest" },
                  { value: "requests", label: "Most requested" },
                  { value: "mrr", label: "Most MRR asking" },
                ]}
              />
              <span className="text-[12px] text-ink-3 tabular-nums md:ml-auto">
                {list.length} {list.length === 1 ? "idea" : "ideas"}
              </span>
            </div>
            <div className="scroll-row flex flex-wrap items-center gap-1.5">
              {allLabels.map((l) => {
                const on = labels.includes(l);
                const n = labelCounts.get(l) ?? 0;
                return (
                  <button
                    key={l}
                    aria-pressed={on}
                    onClick={() => setParam("labels", (on ? labels.filter((x) => x !== l) : [...labels, l]).join(",") || null)}
                    className={cx(
                      "inline-flex h-6 items-center gap-1 rounded-full border px-2 text-[12px] font-medium",
                      on ? "border-accent/40 bg-accent-soft text-accent" : n ? "border-line text-ink-2 hover:bg-hover" : "border-line text-ink-3 opacity-60 hover:opacity-100",
                    )}
                  >
                    {LABEL_NAME[l] ?? l}
                    <span className="tabular-nums text-ink-3">{n}</span>
                  </button>
                );
              })}
              {labels.length > 0 && (
                <button onClick={() => setParam("labels", null)} className="h-6 px-1.5 text-[12px] text-ink-3 hover:text-ink">
                  Clear labels
                </button>
              )}
            </div>
          </div>

          {visibleChecked.length > 0 && (
            <div className="scroll-row flex flex-wrap items-center gap-1.5 border-b border-line bg-accent-soft/50 px-3 py-1.5 md:px-5">
              <span className="mr-1 text-[12px] font-medium tabular-nums">{visibleChecked.length} selected</span>
              <Button size="sm" onClick={() => act(visibleChecked, "pin")}>
                <Pin size={13} /> Pin
              </Button>
              <Button size="sm" onClick={() => act(visibleChecked, "unpin")}>
                <PinOff size={13} /> Unpin
              </Button>
              {list.some((i) => checked.has(i.id) && !i.task) && (
                <Button size="sm" onClick={() => act(visibleChecked, "convert")}>
                  <ListPlus size={13} /> Convert to tasks
                </Button>
              )}
              {stage !== "live" && (
                <Button size="sm" onClick={() => act(visibleChecked, "live")}>
                  <Rocket size={13} /> Mark live
                </Button>
              )}
              {stage !== "backlog" && (
                <Button size="sm" onClick={() => act(visibleChecked, "backlog")}>
                  <Undo2 size={13} /> Back to backlog
                </Button>
              )}
              {stage !== "archived" && (
                <Button size="sm" onClick={() => act(visibleChecked, "archived")}>
                  <Archive size={13} /> Archive
                </Button>
              )}
              <Button size="sm" variant="ghost" className="hover:text-danger" onClick={() => act(visibleChecked, "delete")}>
                <Trash2 size={13} /> Delete
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setChecked(new Set())}>
                Clear
              </Button>
              {bulk.error && <span className="text-[12px] text-danger">{(bulk.error as Error).message}</span>}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-auto">
            {adding && <NewIdea onDone={(id) => (setAdding(false), id && setParam("idea", id))} />}
            {ideas.isLoading ? (
              <p className="p-6 text-[13px] text-ink-3">Loading…</p>
            ) : !list.length ? (
              <EmptyState
                icon={<Lightbulb size={18} />}
                title={all.length ? "No ideas match" : "No ideas yet"}
                action={
                  !adding && (
                    <Button variant="primary" onClick={() => setAdding(true)}>
                      <Plus size={15} /> New idea
                    </Button>
                  )
                }
              >
                {all.length
                  ? stage === "live"
                    ? "Ideas show up here once they're live: mark one live, or finish the task made from it."
                    : stage === "archived"
                      ? "Archived ideas land here. Nothing is archived yet."
                      : "Try other labels or filters."
                  : "Log feature ideas, concepts and strategies. They're labelled automatically and can become tasks when you're ready. Agents can add them with log_idea."}
              </EmptyState>
            ) : (
              <ul className="divide-y divide-line">
                {list.map((i) => {
                  const o = i.suggested_owner_id ? byId.get(i.suggested_owner_id) : undefined;
                  return (
                    <li key={i.id} className={cx("group flex items-start hover:bg-hover", selectedId === i.id && "bg-active", i.pinned_at && "bg-[#fffaf0] dark:bg-[#e5a00d]/5")}>
                      <label className={cx("flex h-11 w-8 shrink-0 cursor-pointer items-center justify-end md:w-10", !checked.size && "md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100")}>
                        <input type="checkbox" aria-label={`Select ${i.title}`} checked={checked.has(i.id)} onChange={() => toggleCheck(i.id)} />
                      </label>
                      <button onClick={() => setParam("idea", i.id)} className="flex min-w-0 flex-1 items-start gap-4 py-3 pr-1 pl-2.5 text-left">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            {i.pinned_at && <Pin size={13} className="shrink-0 text-[#e5a00d]" fill="currentColor" aria-label="Pinned" />}
                            <span className="truncate text-[14px] font-medium">{i.title}</span>
                            {i.stage !== "backlog" && (stage === "all" || i.stage === "live") ? (
                              <Tag tone={STAGE[i.stage].tone}>{STAGE[i.stage].label}</Tag>
                            ) : (
                              i.status !== "new" && i.stage === "backlog" && <Tag tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Tag>
                            )}
                            {i.request_count > 0 && (
                              <span
                                title={`Requested by ${i.requested_by.map((c) => c.name).join(", ")}${i.request_times > i.request_count ? ` (asked ${i.request_times} times)` : ""}`}
                                className="inline-flex h-[22px] shrink-0 items-center gap-1 rounded-[6px] bg-accent-soft px-1.5 text-[12px] font-medium text-accent"
                              >
                                <Users size={12} /> {i.request_count}
                                {i.request_times > i.request_count && <span className="font-normal opacity-80">· {i.request_times}×</span>}
                                {i.request_mrr ? <span className="font-normal opacity-80">· {money(i.request_mrr)}</span> : null}
                              </span>
                            )}
                          </div>
                          {i.body && <p className="mt-0.5 line-clamp-2 text-[13px] text-ink-2">{plain(i.body)}</p>}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1">
                            {i.labels_by === "pending" ? (
                              <span className="inline-flex items-center gap-1 text-[12px] text-agent">
                                <Sparkles size={12} className="animate-pulse" /> Labelling…
                              </span>
                            ) : (
                              i.labels.map((l) => <IdeaLabel key={l} label={l} />)
                            )}
                          </div>
                        </div>
                        <div className="hidden w-44 shrink-0 pt-0.5 sm:block">
                          {o ? <MemberChip member={o} size={18} /> : <span className="text-[12px] text-ink-3">No owner yet</span>}
                        </div>
                        <span className="hidden w-16 shrink-0 pt-0.5 text-right text-[12px] text-ink-3 md:block">{timeAgo(i.created_at)}</span>
                      </button>
                      <div className="flex h-11 shrink-0 items-center pr-2 md:pr-4">
                        <IdeaActions
                          idea={i}
                          canDel={canDelete(me, i.created_by)}
                          onAction={(a) => (a === "edit" ? setParam("idea", i.id) : act([i.id], a))}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>

        {selected && <IdeaPanel key={selected.id} idea={selected} byId={byId} members={members.data ?? []} labels={allLabels} onClose={() => setParam("idea", null)} />}
      </div>
    </div>
  );
}

/** The ⋯ menu on an idea: pin, edit, convert to a task, move between backlog / live / archived, delete. */
function IdeaActions({ idea, canDel, onAction, align = "right" }: { idea: Idea; canDel: boolean; onAction: (a: string) => void; align?: "left" | "right" }) {
  const options = [
    idea.pinned_at ? { value: "unpin", label: "Unpin", icon: <PinOff size={14} /> } : { value: "pin", label: "Pin to top", icon: <Pin size={14} /> },
    { value: "edit", label: "Open and edit", icon: <Pencil size={14} /> },
    ...(!idea.task ? [{ value: "convert", label: "Convert to task…", icon: <ListPlus size={14} /> }] : []),
    ...(idea.stage !== "live" ? [{ value: "live", label: "Mark live", icon: <Rocket size={14} /> }] : []),
    ...(idea.stage !== "backlog" ? [{ value: "backlog", label: "Move to backlog", icon: <Undo2 size={14} /> }] : []),
    ...(idea.stage !== "archived" ? [{ value: "archived", label: "Archive", icon: <Archive size={14} /> }] : []),
    ...(canDel ? [{ value: "delete", label: "Delete…", icon: <Trash2 size={14} className="text-danger" /> }] : []),
  ];
  return (
    <Menu
      label={`Actions for ${idea.title}`}
      align={align}
      width="w-48"
      options={options}
      onChange={onAction}
      trigger={
        <span className="flex h-7 w-7 items-center justify-center rounded-md text-ink-3 hover:bg-active hover:text-ink" aria-label="More actions">
          <MoreHorizontal size={15} />
        </span>
      }
    />
  );
}

const plain = (md: string) =>
  md
    .replace(/[#*_`>]+/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();

function NewIdea({ onDone }: { onDone: (id?: string) => void }) {
  const [title, setTitle] = useState("");
  const editor = useRef<EditorHandle>(null);
  const qc = useQueryClient();
  const create = useMutation({
    mutationFn: () => api.post<Idea>("/api/ideas", { title, body: editor.current?.getMarkdown() ?? "" }),
    onSuccess: (idea) => {
      qc.invalidateQueries({ queryKey: ["ideas"] });
      onDone(idea.id);
    },
  });
  return (
    <div className="border-b border-line bg-panel px-3 py-4 md:px-5">
      <div className="rounded-xl border border-line-strong bg-canvas p-3.5 shadow-card">
        <input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onDone()}
          placeholder="Idea in one line, e.g. Let merchants pay creators inside the app"
          aria-label="Idea title"
          maxLength={200}
          className="w-full bg-transparent text-[15px] font-semibold outline-none placeholder:font-normal placeholder:text-ink-3"
        />
        <div className="mt-2 text-[14px]">
          <RichEditor ref={editor} placeholder="The problem, the idea, and why it matters (optional)" onSubmit={() => title.trim() && create.mutate()} />
        </div>
        <div className="mt-3 flex items-center gap-2">
          <span className="flex items-center gap-1 text-[12px] text-ink-3">
            <Sparkles size={12} className="text-agent" /> Labels and a suggested owner are added automatically.
          </span>
          {create.error && <span className="truncate text-[12px] text-danger">{(create.error as Error).message}</span>}
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => onDone()}>
            Cancel
          </Button>
          <Button variant="primary" size="sm" onClick={() => create.mutate()} disabled={!title.trim() || create.isPending}>
            {create.isPending ? "Adding…" : "Add idea"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function IdeaPanel({ idea, byId, members, labels, onClose }: { idea: Idea; byId: Map<string, Member>; members: Member[]; labels: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const me = useMe().data?.member;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(idea.title);
  const editor = useRef<EditorHandle>(null);
  const [converting, setConverting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => setTitle(idea.title), [idea.title]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["ideas"] });
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api.patch<Idea>(`/api/ideas/${idea.id}`, b), onSuccess: refresh });
  const relabel = useMutation({ mutationFn: () => api.post<Idea>(`/api/ideas/${idea.id}/relabel`), onSuccess: refresh });
  const del = useMutation({
    mutationFn: () => api.del(`/api/ideas/${idea.id}`),
    onSuccess: () => (refresh(), onClose()),
  });
  const owner = idea.suggested_owner_id ? byId.get(idea.suggested_owner_id) : undefined;
  const author = byId.get(idea.created_by);
  const err = patch.error || relabel.error;

  return (
    <aside className="fixed inset-0 z-40 flex flex-col bg-canvas md:static md:z-auto md:w-[440px] md:shrink-0 md:border-l md:border-line">
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-line px-4">
        <Lightbulb size={15} className="text-ink-3" />
        <Tag tone={STAGE[idea.stage].tone}>{STAGE[idea.stage].label}</Tag>
        <span className="truncate text-[12px] text-ink-3">
          Added by {author?.name ?? "someone"} {timeAgo(idea.created_at)}
        </span>
        <span className="ml-auto flex items-center gap-0.5">
          {!idea.task && (
            <Button size="sm" className="mr-1" onClick={() => setConverting(true)}>
              <ListPlus size={13} /> <span className="hidden sm:inline">Convert to task</span>
              <span className="sm:hidden">Convert</span>
            </Button>
          )}
          <IconButton
            label={idea.pinned_at ? "Unpin" : "Pin to top"}
            aria-pressed={!!idea.pinned_at}
            className={cx(idea.pinned_at && "text-[#e5a00d]")}
            onClick={() => patch.mutate({ pinned: !idea.pinned_at })}
          >
            <Pin size={15} fill={idea.pinned_at ? "currentColor" : "none"} />
          </IconButton>
          <IdeaActions
            idea={idea}
            canDel={canDelete(me, idea.created_by)}
            onAction={(a) =>
              a === "delete"
                ? setConfirmDelete(true)
                : a === "convert"
                  ? setConverting(true)
                  : a === "edit"
                  ? setEditing(true)
                  : a === "pin" || a === "unpin"
                    ? patch.mutate({ pinned: a === "pin" })
                    : patch.mutate({ stage: a })
            }
          />
          <IconButton label="Close" onClick={onClose}>
            <X size={16} />
          </IconButton>
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto px-4 py-4">
        {editing ? (
          <>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={cx(inputClass, "text-[15px] font-semibold")} aria-label="Title" />
            <div className="mt-2 rounded-lg border border-line px-3 py-2 text-[14px]">
              <RichEditor ref={editor} initial={idea.body} autoFocus />
            </div>
            <div className="mt-2 flex gap-2">
              <Button
                size="sm"
                variant="primary"
                onClick={() => patch.mutate({ title, body: editor.current?.getMarkdown() ?? idea.body }, { onSuccess: () => setEditing(false) })}
              >
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <button onClick={() => setEditing(true)} className="block w-full rounded-lg text-left hover:bg-hover/60" title="Click to edit">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em]">{idea.title}</h2>
            <div className="mt-2 text-[14px]">{idea.body ? <Markdown text={idea.body} /> : <span className="text-ink-3">Add details…</span>}</div>
          </button>
        )}
        {idea.source_url && (
          <a href={idea.source_url} target="_blank" rel="noreferrer noopener" className="mt-3 inline-flex max-w-full items-center gap-1.5 text-[12px] text-accent hover:underline">
            <ExternalLink size={12} /> <span className="truncate">{idea.source_url.replace(/^https?:\/\//, "")}</span>
          </a>
        )}

        <div className="mt-5 space-y-3 border-t border-line pt-4">
          <div className="flex items-start gap-3">
            <span className="w-28 shrink-0 pt-1 text-[13px] text-ink-3">Labels</span>
            <div className="min-w-0 flex-1">
              <MultiSelect
                label="Edit labels"
                width="w-56"
                trigger={
                  <span className="flex min-h-7 flex-wrap items-center gap-1 rounded-md px-1 py-0.5 hover:bg-hover">
                    {idea.labels_by === "pending" ? (
                      <span className="inline-flex items-center gap-1 text-[12px] text-agent">
                        <Sparkles size={12} className="animate-pulse" /> Labelling…
                      </span>
                    ) : idea.labels.length ? (
                      idea.labels.map((l) => <IdeaLabel key={l} label={l} />)
                    ) : (
                      <span className="text-[13px] text-ink-3">Add labels</span>
                    )}
                  </span>
                }
                value={idea.labels}
                onChange={(next) => patch.mutate({ labels: next })}
                options={labels.map((l) => ({ value: l, label: LABEL_NAME[l] ?? l }))}
              />
              <div className="mt-1 flex items-center gap-2 text-[12px] text-ink-3">
                {idea.labels_by === "ai" && (
                  <span className="inline-flex items-center gap-1">
                    <Sparkles size={11} className="text-agent" /> Suggested by AI
                  </span>
                )}
                {idea.labels_by === "fallback" && <span>Matched by keywords</span>}
                {idea.labels_by === "agent" && <span>Set by an agent</span>}
                <button onClick={() => relabel.mutate()} disabled={relabel.isPending} className="inline-flex items-center gap-1 hover:text-ink">
                  <Wand2 size={11} /> {relabel.isPending ? "Asking AI…" : "Ask AI again"}
                </button>
              </div>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <span className="w-28 shrink-0 pt-1 text-[13px] text-ink-3">Suggested owner</span>
            <div className="min-w-0 flex-1">
              <Menu
                searchable
                label="Suggested owner"
                trigger={
                  <span className="flex h-7 items-center gap-1.5 rounded-md px-1 hover:bg-hover">
                    <MemberChip member={owner} />
                    {owner?.kind === "agent" && <AgentBadge />}
                  </span>
                }
                value={idea.suggested_owner_id ?? "none"}
                onChange={(id) => patch.mutate({ suggested_owner_id: id === "none" ? null : id })}
                options={assigneeOptions(members).map((o) => (o.value === "none" ? { ...o, label: "No owner" } : o))}
              />
              {idea.owner_reason && <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{idea.owner_reason}</p>}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="w-28 shrink-0 text-[13px] text-ink-3">Stage</span>
            <div className="flex rounded-lg border border-line-strong bg-subtle p-0.5">
              {(["backlog", "live", "archived"] as IdeaStage[]).map((v) => (
                <button
                  key={v}
                  aria-pressed={idea.stage === v}
                  onClick={() => idea.stage !== v && patch.mutate({ stage: v })}
                  className={cx("h-6 rounded-md px-2 text-[12px] font-medium", idea.stage === v ? "bg-canvas text-ink shadow-btn" : "text-ink-3 hover:text-ink-2")}
                >
                  {STAGE[v].label}
                </button>
              ))}
            </div>
          </div>
          {idea.stage === "live" && (
            <p className="-mt-1 pl-[124px] text-[12px] text-ink-3">
              Live {idea.live_at ? timeAgo(idea.live_at) : ""}
              {idea.request_count ? ` · ${idea.request_count} customer${idea.request_count > 1 ? "s" : ""} asked for this` : ""}
            </p>
          )}
          {idea.stage === "backlog" && (
          <div className="flex items-center gap-3">
            <span className="w-28 shrink-0 text-[13px] text-ink-3">Progress</span>
            {idea.status === "converted" ? (
              <Tag tone="green">Task created</Tag>
            ) : (
              <Menu
                label="Status"
                trigger={
                  <span className="flex h-7 items-center rounded-md px-1 hover:bg-hover">
                    <Tag tone={STATUS[idea.status].tone}>{STATUS[idea.status].label}</Tag>
                  </span>
                }
                value={idea.status}
                onChange={(st: IdeaStatus) => patch.mutate({ status: st })}
                options={(["new", "exploring", "planned"] as IdeaStatus[]).map((st) => ({ value: st, label: STATUS[st].label }))}
              />
            )}
          </div>
          )}
        </div>

        <RequestsSection idea={idea} />

        <div className="mt-5 rounded-xl border border-line bg-panel p-3.5">
          {idea.task ? (
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-ink-2">This idea is now</span>
              <Link to={`/t/${idea.task.key}`} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                {idea.task.key} <ArrowRight size={13} />
              </Link>
            </div>
          ) : (
            <>
              <div className="text-[13px] font-medium">Ready to work on it?</div>
              <p className="mt-0.5 text-[12px] text-ink-3">Pick its project, assignee, status and labels; the idea links to the new task.</p>
              <Button variant="primary" className="mt-3 w-full" onClick={() => setConverting(true)}>
                <ListPlus size={14} /> Convert to task
              </Button>
            </>
          )}
        </div>
        {err && <p className="mt-3 text-[13px] text-danger">{(err as Error).message}</p>}
      </div>
      <ConvertIdeasModal ideas={converting ? [idea] : []} members={members} onClose={() => setConverting(false)} />
      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Delete this idea?">
        <div className="space-y-2 px-4 py-4 text-[13px] text-ink-2">
          <p className="font-medium text-ink">{idea.title}</p>
          <p>
            {idea.request_count ? `Its ${idea.request_count} customer request${idea.request_count > 1 ? "s are" : " is"} deleted too. ` : ""}
            {idea.task ? `The task ${idea.task.key} stays. ` : ""}This can't be undone; archive it instead if you might want it back.
          </p>
          {del.error && <p className="text-danger">{(del.error as Error).message}</p>}
        </div>
        <ModalFooter>
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
            Cancel
          </Button>
          <Button variant="ghost" onClick={() => (patch.mutate({ stage: "archived" }), setConfirmDelete(false))}>
            <Archive size={13} /> Archive instead
          </Button>
          <Button variant="danger" onClick={() => del.mutate()} disabled={del.isPending}>
            {del.isPending ? "Deleting…" : "Delete"}
          </Button>
        </ModalFooter>
      </Modal>
    </aside>
  );
}

/** Turn one idea (or several) into tasks, picking the project, assignee, status, priority and labels. */
export function ConvertIdeasModal({ ideas, members, onClose, onDone }: { ideas: Idea[]; members: Member[]; onClose: () => void; onDone?: () => void }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const open = ideas.length > 0;
  const single = ideas.length === 1 ? ideas[0] : null;
  const owner = single?.suggested_owner_id ? members.find((m) => m.id === single.suggested_owner_id) : undefined;
  const anyOwner = ideas.some((i) => i.suggested_owner_id);
  const statuses = useStatuses();
  const projects = useProjects();
  const allLabels = useLabels().data ?? [];
  const [title, setTitle] = useState("");
  const [status, setStatus] = useState("todo");
  const [priority, setPriority] = useState<Priority>("none");
  const [assignee, setAssignee] = useState("none");
  const [project, setProject] = useState("none");
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const pickedLabels: LabelRef[] = labelIds.map((id) => allLabels.find((l) => l.id === id)).filter((l): l is NonNullable<typeof l> => !!l);
  const openKey = ideas.map((i) => i.id).join(",");
  useEffect(() => {
    if (!open) return;
    setTitle(single?.title ?? "");
    setStatus("todo");
    setPriority("none");
    setAssignee("none");
    setProject("none");
    setLabelIds([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  const body = {
    ...(assignee === "suggested" ? { assign: true } : { assignee_id: assignee === "none" ? null : assignee }),
    project_id: project === "none" ? null : project,
    status,
    priority,
    labels: labelIds,
  };
  const convert = useMutation({
    mutationFn: async () =>
      single
        ? { count: 1, tasks: [await api.post<{ task_key: string }>(`/api/ideas/${single.id}/convert`, { ...body, title })] }
        : api.post<{ count: number; tasks: { task_key: string }[] }>("/api/ideas/convert", { ...body, ids: ideas.map((i) => i.id) }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["ideas"] });
      qc.invalidateQueries({ queryKey: ["tasks"] });
      onDone?.();
      onClose();
      if (r.tasks.length === 1) nav(`/t/${r.tasks[0].task_key}`);
    },
  });
  const assigneeMember = members.find((m) => m.id === assignee);
  const waking = assignee === "suggested" ? (single ? owner?.kind === "agent" : ideas.some((i) => members.find((m) => m.id === i.suggested_owner_id)?.kind === "agent")) : assigneeMember?.kind === "agent";
  const assigneeOpts = [
    ...(single && owner ? [{ value: "suggested", label: `${owner.name} (suggested)` }] : !single && anyOwner ? [{ value: "suggested", label: "Each idea's suggested owner" }] : []),
    ...assigneeOptions(members).filter((o) => !(single && owner && o.value === owner.id)),
  ];

  return (
    <Modal open={open} onClose={onClose} title={single ? "Convert idea to task" : `Convert ${ideas.length} ideas to tasks`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!single || title.trim()) convert.mutate();
        }}
      >
        <div className="space-y-3 px-4 py-4">
          {single ? (
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} className={cx(inputClass, "font-medium")} aria-label="Task title" autoFocus />
          ) : (
            <ul className="max-h-40 list-disc overflow-auto pl-5 text-[13px] text-ink-2">
              {ideas.map((i) => (
                <li key={i.id}>{i.title}</li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Menu
              trigger={
                <Chip>
                  <StatusIcon status={status} size={13} /> {findStatus(statuses, status).name}
                </Chip>
              }
              label="Status"
              value={status}
              onChange={setStatus}
              options={statusOptions(statuses)}
            />
            <Menu
              trigger={
                <Chip>
                  <PriorityIcon priority={priority} size={13} /> {PRIORITY_LABEL[priority]}
                </Chip>
              }
              label="Priority"
              value={priority}
              onChange={setPriority}
              options={PRIORITIES.map((p) => ({ value: p, label: PRIORITY_LABEL[p], icon: <PriorityIcon priority={p} /> }))}
            />
            <Menu
              searchable
              label="Assignee"
              trigger={
                <Chip>
                  {assignee === "suggested" ? (single && owner ? <MemberChip member={owner} size={15} /> : "Suggested owners") : <MemberChip member={assigneeMember} size={15} />}
                </Chip>
              }
              value={assignee}
              onChange={setAssignee}
              options={assigneeOpts}
            />
            <Menu
              searchable
              label="Project"
              trigger={
                <Chip>
                  {project !== "none" ? <ProjectDot id={project} /> : <FolderKanban size={13} />}
                  {projects.data?.find((p) => p.id === project)?.name ?? "No project"}
                </Chip>
              }
              value={project}
              onChange={setProject}
              options={[
                { value: "none", label: "No project" },
                ...(projects.data ?? []).filter((p) => p.status === "active").map((p) => ({ value: p.id, label: p.name, icon: <ProjectDot id={p.id} /> })),
              ]}
            />
            <LabelPicker
              value={pickedLabels}
              onChange={setLabelIds}
              trigger={
                <Chip>
                  <TagIcon size={13} />
                  {pickedLabels.length === 0 ? "Labels" : pickedLabels.length === 1 ? pickedLabels[0].name : `${pickedLabels.length} labels`}
                </Chip>
              }
            />
          </div>
          <p className="text-[12px] text-ink-3">
            {single ? "The task gets the idea's details" : "Each task gets its idea's details"}, who asked for it, and a link back. The idea is marked “Task created” and goes live when the task is done.
            {!single && ideas.some((i) => i.task) ? " Ideas that are already tasks are skipped." : ""}
          </p>
          {convert.error && <p className="text-[13px] text-danger">{(convert.error as Error).message}</p>}
        </div>
        <ModalFooter hint={waking ? <span className="text-agent">Agents assigned are woken as soon as the task is created.</span> : undefined}>
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={convert.isPending || (!!single && !title.trim())}>
            {convert.isPending ? "Creating…" : single ? "Create task" : `Create ${ideas.filter((i) => !i.task).length} tasks`}
          </Button>
        </ModalFooter>
      </form>
    </Modal>
  );
}
