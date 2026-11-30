import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  ChevronsUpDown,
  CircleUser,
  FolderKanban,
  Inbox as InboxIcon,
  ListTodo,
  LogOut,
  Plus,
  Search,
  Users,
  Settings,
  Layers,
  Megaphone,
  BarChart3,
  Lightbulb,
  BookOpen,
  Wrench,
  Building,
  MoreHorizontal,
  PanelLeft,
  Mail,
  LifeBuoy,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { type EmailPrefs, type Inbox, type SidebarInfo, type SidebarItem, type SidebarItemKey, type Task, api } from "../api";
import {
  Avatar,
  Button,
  Kbd,
  Modal,
  ModalFooter,
  type ShellContext,
  type TaskDefaults,
  StatusIcon,
  cx,
  inputClass,
  projectTone,
  useMe,
  useMembers,
  useProjects,
  useRealtime,
  useSavedViews,
  useSidebar,
  WorkspaceLogo,
} from "../components";
import { CreateTaskModal } from "./CreateTask";

/** "Priority and assignee are set from this view's filters." Names only what came from filters, not the page's own project. */
export function filterNote(d: TaskDefaults, routeProject?: string) {
  const f = [
    d.status !== undefined && "Status",
    d.priority !== undefined && "Priority",
    d.assigneeId !== undefined && "Assignee",
    d.projectId !== undefined && d.projectId !== routeProject && "Project",
  ].filter(Boolean) as string[];
  if (!f.length) return undefined;
  const list = f.length === 1 ? f[0] : `${f.slice(0, -1).join(", ")} and ${f[f.length - 1].toLowerCase()}`;
  return `${list[0]}${list.slice(1).toLowerCase()} ${f.length === 1 ? "is" : "are"} set from this view's filters.`;
}

export function Layout() {
  const me = useMe();
  const signedIn = !!me.data?.member;
  useRealtime(signedIn);
  const [creating, setCreating] = useState(false);
  // Set by the list page being viewed, so "New task" (button, C key, palette) inherits its filters.
  const [taskDefaults, setTaskDefaults] = useState<TaskDefaults | null>(null);
  const [searching, setSearching] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  const loc = useLocation();

  useEffect(() => setNavOpen(false), [loc.pathname]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching((s) => !s);
        return;
      }
      const t = e.target as HTMLElement;
      if (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      if (e.key === "c" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        setCreating(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  if (me.isLoading) return <div className="p-8 text-ink-3">Loading…</div>;
  if (!signedIn) return <Login google={!!me.data?.auth.google} setup={!!me.data?.auth.setup} />;

  const projectMatch = /^\/projects\/([^/]+)/.exec(loc.pathname);
  const shell: ShellContext = {
    openNav: () => setNavOpen(true),
    openSearch: () => setSearching(true),
    createTask: () => setCreating(true),
    setTaskDefaults,
  };
  return (
    <div className="flex h-full bg-canvas">
      <div className="hidden md:flex">
        <Sidebar shell={shell} />
      </div>
      {navOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden" onClick={() => setNavOpen(false)}>
          <div className="absolute inset-0 bg-[rgba(16,24,40,0.28)]" />
          <div className="relative flex shadow-pop" onClick={(e) => e.stopPropagation()}>
            <Sidebar shell={shell} />
          </div>
        </div>
      )}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0">
        <Outlet context={shell} />
      </main>
      <MobileTabs shell={shell} />
      <CreateTaskModal
        open={creating}
        onClose={() => setCreating(false)}
        defaults={taskDefaults ?? { projectId: projectMatch?.[1] }}
        note={taskDefaults ? filterNote(taskDefaults, projectMatch?.[1]) : undefined}
      />
      {searching && <CommandPalette onClose={() => setSearching(false)} onCreate={() => (setSearching(false), setCreating(true))} />}
    </div>
  );
}

/** Bottom tab bar on phones: the screens people open most, plus quick task creation. */
function MobileTabs({ shell }: { shell: ShellContext }) {
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: () => api.get<Inbox>("/api/inbox") });
  const count = (inbox.data?.questions.length ?? 0) + (inbox.data?.runs.length ?? 0) + (inbox.data?.mentions.length ?? 0);
  const show = useShowItem();
  const tab = (to: string, label: string, icon: ReactNode, end?: boolean, badge?: number) => (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) => cx("relative flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium", isActive ? "text-accent" : "text-ink-3")}
    >
      {icon}
      {label}
      {!!badge && (
        <span className="absolute top-1 left-1/2 ml-2 min-w-4 rounded-full bg-[#e5791d] px-1 text-center text-[10px] leading-4 font-semibold text-white">{badge > 99 ? "99+" : badge}</span>
      )}
    </NavLink>
  );
  return (
    <nav className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/95 backdrop-blur md:hidden" aria-label="Main">
      <div className="flex h-14 items-stretch">
        {show("inbox") && tab("/inbox", "Needs you", <InboxIcon size={20} />, false, count)}
        {show("all") && tab("/", "Tasks", <ListTodo size={20} />, true)}
        <button onClick={shell.createTask} className="flex flex-1 items-center justify-center" aria-label="New task">
          <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-white shadow-pop">
            <Plus size={20} />
          </span>
        </button>
        {show("ideas") && tab("/ideas", "Ideas", <Lightbulb size={20} />)}
        <button onClick={shell.openNav} className="flex flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-ink-3" aria-label="More">
          <MoreHorizontal size={20} />
          More
        </button>
      </div>
    </nav>
  );
}

function NavItem({ to, icon, children, end, badge }: { to: string; icon: ReactNode; children: ReactNode; end?: boolean; badge?: number }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx(
          "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium",
          isActive ? "bg-active text-ink" : "text-ink-2 hover:bg-hover hover:text-ink",
        )
      }
    >
      <span className="flex w-4 justify-center text-ink-3">{icon}</span>
      <span className="truncate">{children}</span>
      {!!badge && <span className="ml-auto rounded-[5px] bg-[#e5791d] px-1.5 text-[11px] leading-[18px] font-semibold text-white">{badge}</span>}
    </NavLink>
  );
}

function Sidebar({ shell }: { shell: ShellContext }) {
  const me = useMe().data!;
  const projects = useProjects();
  const views = useSavedViews();
  const location = useLocation();
  const inbox = useQuery({ queryKey: ["inbox"], queryFn: () => api.get<Inbox>("/api/inbox") });
  const inboxCount = (inbox.data?.questions.length ?? 0) + (inbox.data?.runs.length ?? 0) + (inbox.data?.mentions.length ?? 0);
  const qc = useQueryClient();
  const nav = useNavigate();
  const [userMenu, setUserMenu] = useState(false);
  const [customizing, setCustomizing] = useState(false);
  const [emailPrefs, setEmailPrefs] = useState(false);
  const show = useShowItem();
  // Ticket views only while tickets are turned on.
  const favoriteViews = (views.data ?? []).filter((v) => v.favorite && (v.scope !== "tickets" || !!me.workspace?.tickets_enabled));

  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-line bg-panel">
      <div className="px-3 pt-3">
        <button
          onClick={() => nav("/workspace")}
          className="flex h-9 w-full items-center gap-2 rounded-lg px-1.5 text-left hover:bg-hover"
          title="Open the workspace record"
        >
          <WorkspaceLogo name={me.workspace?.name ?? ""} logoUrl={me.workspace?.logo_url} size={24} />
          <span className="flex-1 truncate text-[14px] font-semibold">{me.workspace?.name}</span>
        </button>
        <div className="mt-2 flex flex-col gap-0.5">
          <button onClick={shell.openSearch} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-ink-2 hover:bg-hover hover:text-ink">
            <Search size={15} className="text-ink-3" /> Search
            <span className="ml-auto flex gap-0.5">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
            </span>
          </button>
          <button onClick={shell.createTask} className="flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium text-ink-2 hover:bg-hover hover:text-ink">
            <Plus size={15} className="text-ink-3" /> New task
            <span className="ml-auto">
              <Kbd>C</Kbd>
            </span>
          </button>
        </div>
      </div>

      <div className="mt-3 flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3">
        <nav className="flex flex-col gap-0.5">
          {show("inbox") && (
            <NavItem to="/inbox" icon={<InboxIcon size={15} />} badge={inboxCount}>
              Needs you
            </NavItem>
          )}
          {show("feed") && (
            <NavItem to="/feed" icon={<Megaphone size={15} />}>
              Feed
            </NavItem>
          )}
          {show("my") && (
            <NavItem to="/my" icon={<CircleUser size={15} />}>
              My tasks
            </NavItem>
          )}
          {show("ideas") && (
            <NavItem to="/ideas" icon={<Lightbulb size={15} />}>
              Ideas
            </NavItem>
          )}
          {show("customers") && (
            <NavItem to="/customers" icon={<Building size={15} />}>
              Customers
            </NavItem>
          )}
          {me.workspace?.tickets_enabled && show("tickets") && (
            <NavItem to="/tickets" icon={<LifeBuoy size={15} />}>
              Tickets
            </NavItem>
          )}
          {show("policies") && (
            <NavItem to="/policies" icon={<BookOpen size={15} />}>
              Policies
            </NavItem>
          )}
          {show("all") && (
            <NavItem to="/" end icon={<ListTodo size={15} />}>
              All tasks
            </NavItem>
          )}
        </nav>

        {TEAM_ITEMS.some(show) && <div className="mt-5 mb-1 px-2 text-[12px] font-medium text-ink-3">Team</div>}
        <nav className="flex flex-col gap-0.5">
          {show("workspace") && (
            <NavItem to="/workspace" icon={<Building2 size={15} />}>
              Overview
            </NavItem>
          )}
          {show("team") && (
            <NavItem to="/team" icon={<Users size={15} />}>
              Members & agents
            </NavItem>
          )}
          {show("reports") && (
            <NavItem to="/reports" icon={<BarChart3 size={15} />}>
              Reports
            </NavItem>
          )}
          {show("projects") && (
            <NavItem to="/projects" end icon={<FolderKanban size={15} />}>
              Projects
            </NavItem>
          )}
          {show("tools") && (
            <NavItem to="/tools" icon={<Wrench size={15} />}>
              Tools
            </NavItem>
          )}
          {show("settings") && (
            <NavItem to="/settings" icon={<Settings size={15} />}>
              Workspace settings
            </NavItem>
          )}
        </nav>

        {show("favorite_views") && !!favoriteViews.length && (
          <>
            <div className="mt-5 mb-1 px-2 text-[12px] font-medium text-ink-3">Favorite views</div>
            <nav className="flex flex-col gap-0.5">
              {favoriteViews.map((v) => {
                const path = v.scope === "tickets" ? "/tickets" : "/";
                const active = location.pathname === path && new URLSearchParams(location.search).get("view") === v.id;
                return (
                  <Link
                    key={v.id}
                    to={`${path}?view=${v.id}`}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "flex h-8 items-center gap-2 rounded-md px-2 text-[13px] font-medium",
                      active ? "bg-active text-ink" : "text-ink-2 hover:bg-hover hover:text-ink",
                    )}
                  >
                    <span className="flex w-4 justify-center text-ink-3">
                      <Layers size={14} />
                    </span>
                    <span className="truncate">{v.name}</span>
                  </Link>
                );
              })}
            </nav>
          </>
        )}

        {show("project_list") && !!projects.data?.filter((p) => p.status === "active").length && (
          <>
            <div className="mt-5 mb-1 px-2 text-[12px] font-medium text-ink-3">Projects</div>
            <nav className="flex flex-col gap-0.5">
              {projects.data
                .filter((p) => p.status === "active")
                .map((p) => (
                  <NavItem key={p.id} to={`/projects/${p.id}`} icon={<ProjectDot id={p.id} />}>
                    {p.name}
                  </NavItem>
                ))}
            </nav>
          </>
        )}
      </div>

      <div className="relative border-t border-line p-3">
        <button onClick={() => setUserMenu((o) => !o)} className="flex h-9 w-full items-center gap-2 rounded-lg px-1.5 text-left hover:bg-hover">
          <Avatar member={me.member} size={22} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-medium">{me.member?.name}</span>
          </span>
          <ChevronsUpDown size={14} className="text-ink-3" />
        </button>
        {userMenu && (
          <div className="absolute right-3 bottom-14 left-3 z-50 rounded-[10px] bg-canvas p-1 shadow-pop">
            <button
              onClick={() => nav(`/team/${me.member!.handle}`)}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover"
            >
              <CircleUser size={14} className="text-ink-3" /> My profile
            </button>
            <button
              onClick={() => (setUserMenu(false), setCustomizing(true))}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover"
            >
              <PanelLeft size={14} className="text-ink-3" /> Customize sidebar
            </button>
            <button
              onClick={() => (setUserMenu(false), setEmailPrefs(true))}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover"
            >
              <Mail size={14} className="text-ink-3" /> Email notifications
            </button>
            <button
              onClick={async () => {
                await api.post("/auth/logout");
                qc.invalidateQueries();
              }}
              className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-[13px] hover:bg-hover"
            >
              <LogOut size={14} className="text-ink-3" /> Sign out
            </button>
          </div>
        )}
      </div>
      {customizing && <CustomizeSidebar onClose={() => setCustomizing(false)} />}
      {emailPrefs && <EmailNotifications onClose={() => setEmailPrefs(false)} />}
    </aside>
  );
}

const TEAM_ITEMS: SidebarItemKey[] = ["workspace", "team", "reports", "projects", "tools", "settings"];

/** show("ideas") → is that sidebar item visible for me? Everything shows while loading. */
function useShowItem() {
  const sidebar = useSidebar();
  const hidden = useMemo(() => new Set(sidebar.data?.hidden ?? []), [sidebar.data]);
  return (key: SidebarItemKey) => !hidden.has(key);
}

/** Each person's own show/hide on top of the profile an admin gave them. */
function CustomizeSidebar({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const sidebar = useSidebar();
  const [hidden, setHidden] = useState<Set<SidebarItemKey> | null>(null);
  useEffect(() => {
    if (sidebar.data && !hidden) setHidden(new Set(sidebar.data.hidden));
  }, [sidebar.data, hidden]);
  const save = useMutation({
    mutationFn: (body: object) => api.put<SidebarInfo>("/api/sidebar", body),
    onSuccess: (d) => (qc.setQueryData(["sidebar"], d), onClose()),
  });
  const d = sidebar.data;
  const base = new Set(d?.profile?.hidden ?? []);
  const submit = () => {
    if (!hidden) return;
    // Store only the differences from the profile.
    const keys = d!.items.map((i) => i.key);
    save.mutate({ hidden: keys.filter((k) => hidden.has(k) && !base.has(k)), shown: keys.filter((k) => !hidden.has(k) && base.has(k)) });
  };
  const groups: [SidebarItem["group"], string][] = [
    ["main", "Pages"],
    ["team", "Team"],
    ["sections", "Lists"],
  ];
  return (
    <Modal open onClose={onClose} title="Customize sidebar">
      <div className="space-y-4 p-4">
        <p className="text-[13px] text-ink-3">
          {d?.profile
            ? `Your sidebar starts from the “${d.profile.name}” profile${d.profile.source === "default" ? ", the workspace default" : ""}. Changes here apply only to you.`
            : "Choose what appears in your sidebar. Changes apply only to you."}{" "}
          Hidden pages are still reachable from search (⌘K).
        </p>
        {d && hidden && (
          <div className="grid gap-4 sm:grid-cols-3">
            {groups.map(([g, title]) => (
              <div key={g}>
                <div className="mb-1.5 text-[12px] font-medium text-ink-3">{title}</div>
                <div className="space-y-1">
                  {d.items
                    .filter((i) => i.group === g)
                    .map((i) => (
                      <label key={i.key} className="flex items-center gap-2 text-[13px]">
                        <input
                          type="checkbox"
                          checked={!hidden.has(i.key)}
                          onChange={(e) => {
                            const next = new Set(hidden);
                            if (e.target.checked) next.delete(i.key);
                            else next.add(i.key);
                            setHidden(next);
                          }}
                        />
                        {i.label}
                        {base.has(i.key) !== hidden.has(i.key) && <span className="text-[11px] text-ink-3">(changed)</span>}
                      </label>
                    ))}
                </div>
              </div>
            ))}
          </div>
        )}
        {save.error && <p className="text-[12px] text-danger">{save.error.message}</p>}
      </div>
      <ModalFooter>
        {!!(d?.personal.hidden.length || d?.personal.shown.length) && (
          <Button variant="ghost" className="mr-auto" disabled={save.isPending} onClick={() => save.mutate({ reset: true })}>
            {d?.profile ? "Reset to profile" : "Show everything"}
          </Button>
        )}
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!hidden || save.isPending} onClick={submit}>
          Save
        </Button>
      </ModalFooter>
    </Modal>
  );
}

/** Which emails I get. Shows how to turn email on when the workspace hasn't. */
function EmailNotifications({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const prefs = useQuery({ queryKey: ["email-prefs"], queryFn: () => api.get<EmailPrefs>("/api/email-prefs") });
  const [off, setOff] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (prefs.data && !off) setOff(new Set(prefs.data.off));
  }, [prefs.data, off]);
  const save = useMutation({
    mutationFn: () => api.put<EmailPrefs>("/api/email-prefs", { off: [...(off ?? [])] }),
    onSuccess: (d) => (qc.setQueryData(["email-prefs"], d), onClose()),
  });
  const d = prefs.data;
  return (
    <Modal open onClose={onClose} title="Email notifications">
      <div className="space-y-3 p-4 text-[13px]">
        {d && !d.enabled && (
          <p className="text-ink-3">
            This workspace doesn't send email yet, so everything shows up in your Inbox instead. An admin can turn email on; Settings → Email
            explains how. You can still choose below what you'll get once it's on.
          </p>
        )}
        {d?.enabled && <p className="text-ink-3">Emails go to {d.email}. Everything also shows up in your Inbox.</p>}
        {d && off && (
          <div className="space-y-1.5">
            {d.kinds.map((k) => (
              <label key={k.key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={!off.has(k.key)}
                  onChange={(e) => {
                    const next = new Set(off);
                    if (e.target.checked) next.delete(k.key);
                    else next.add(k.key);
                    setOff(next);
                  }}
                />
                {k.label}
              </label>
            ))}
          </div>
        )}
        <p className="text-[12px] text-ink-3">Invites and password-reset links are always emailed.</p>
        {save.error && <p className="text-[12px] text-danger">{save.error.message}</p>}
      </div>
      <ModalFooter>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" disabled={!off || save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
      </ModalFooter>
    </Modal>
  );
}

export function ProjectDot({ id, size = 10 }: { id: string; size?: number }) {
  const colors: Record<string, string> = {
    blue: "#2b6feb",
    green: "#1f9d5c",
    amber: "#d49b00",
    pink: "#d9467a",
    teal: "#1a9aa0",
    orange: "#e5791d",
  };
  return <span className="inline-block shrink-0 rounded-[3px]" style={{ width: size, height: size, background: colors[projectTone(id)] }} />;
}

// ---------- ⌘K ----------

interface PaletteItem {
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
}

function CommandPalette({ onClose, onCreate }: { onClose: () => void; onCreate: () => void }) {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const nav = useNavigate();
  const members = useMembers();
  const projects = useProjects();
  const ticketsOn = !!useMe().data?.workspace?.tickets_enabled;
  const tasks = useQuery({
    queryKey: ["tasks", "search", q],
    queryFn: () => api.get<Task[]>(`/api/tasks?${new URLSearchParams(q ? { q } : {})}`),
    staleTime: 5_000,
  });
  const go = (to: string) => () => (onClose(), nav(to));
  const items = useMemo<PaletteItem[]>(() => {
    const match = (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());
    const pages: PaletteItem[] = [
      { id: "new", label: "Create task", icon: <Plus size={15} />, run: onCreate },
      { id: "inbox", label: "Needs you", icon: <InboxIcon size={15} />, run: go("/inbox") },
      { id: "my", label: "My tasks", icon: <CircleUser size={15} />, run: go("/my") },
      { id: "all", label: "All tasks", icon: <ListTodo size={15} />, run: go("/") },
      { id: "ws", label: "Team overview", icon: <Building2 size={15} />, run: go("/workspace") },
      { id: "settings", label: "Workspace settings", icon: <Settings size={15} />, run: go("/settings") },
      { id: "feed", label: "Feed", icon: <Megaphone size={15} />, run: go("/feed") },
      { id: "ideas", label: "Ideas", icon: <Lightbulb size={15} />, run: go("/ideas") },
      { id: "customers", label: "Customers", icon: <Building size={15} />, run: go("/customers") },
      ...(ticketsOn ? [{ id: "tickets", label: "Tickets", icon: <LifeBuoy size={15} />, run: go("/tickets") }] : []),
      { id: "reports", label: "Reports", icon: <BarChart3 size={15} />, run: go("/reports") },
      { id: "team", label: "Members & agents", icon: <Users size={15} />, run: go("/team") },
      { id: "projects", label: "Projects", icon: <FolderKanban size={15} />, run: go("/projects") },
    ].filter((p) => match(p.label));
    const ppl: PaletteItem[] = (members.data ?? [])
      .filter((m) => m.active && (match(m.name) || match(m.handle)))
      .slice(0, 5)
      .map((m) => ({ id: m.id, label: m.name, hint: m.kind === "agent" ? "Agent" : "Person", icon: <Avatar member={m} size={16} />, run: go(`/team/${m.handle}`) }));
    const prj: PaletteItem[] = (projects.data ?? [])
      .filter((p) => match(p.name))
      .slice(0, 4)
      .map((p) => ({ id: p.id, label: p.name, hint: "Project", icon: <ProjectDot id={p.id} />, run: go(`/projects/${p.id}`) }));
    const tsk: PaletteItem[] = (tasks.data ?? [])
      .slice(0, 8)
      .map((t) => ({ id: t.id, label: t.title, hint: t.key, icon: <StatusIcon status={t.status_key ?? t.status} />, run: go(`/t/${t.key}`) }));
    return [...tsk, ...ppl, ...prj, ...pages];
  }, [q, members.data, projects.data, tasks.data, ticketsOn]);
  useEffect(() => setSel(0), [q]);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current?.querySelector(`[data-i="${sel}"]`)?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-[rgba(16,24,40,0.28)] px-4 pt-[12vh] dark:bg-black/60" onMouseDown={onClose}>
      <div className="w-full max-w-xl overflow-hidden rounded-xl bg-canvas shadow-pop" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex h-12 items-center gap-2 border-b border-line px-4">
          <Search size={16} className="text-ink-3" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(s + 1, items.length - 1)));
              if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
              if (e.key === "Enter") items[sel]?.run();
            }}
            placeholder="Search tasks, people, projects…"
            className="h-full flex-1 bg-transparent text-[14px] outline-none placeholder:text-ink-3"
          />
          <Kbd>esc</Kbd>
        </div>
        <div ref={listRef} className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.map((it, i) => (
            <button
              key={it.id}
              data-i={i}
              onMouseMove={() => setSel(i)}
              onClick={it.run}
              className={cx("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px]", i === sel && "bg-hover")}
            >
              <span className="flex w-4 justify-center text-ink-3">{it.icon}</span>
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.hint && <span className="text-[12px] text-ink-3">{it.hint}</span>}
            </button>
          ))}
          {!items.length && <div className="px-3 py-6 text-center text-[13px] text-ink-3">Nothing matches “{q}”.</div>}
        </div>
      </div>
    </div>
  );
}

// ---------- Sign-in ----------

/** Where to go after signing in: ?next=… (e.g. back to an MCP consent screen) or the current page. */
function afterSignIn() {
  const next = new URLSearchParams(location.search).get("next");
  const safe = next && next.startsWith("/") && !next.startsWith("//") ? next : location.pathname;
  location.assign(safe);
}

export function AuthCard({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const brand = useMe().data?.brand;
  return (
    <div className="flex min-h-full items-center justify-center bg-panel px-4 py-10">
      <div className="w-full max-w-[380px]">
        <div className="mb-6">
          <WorkspaceLogo name={brand?.name ?? "A"} logoUrl={brand?.logo_url} size={36} />
        </div>
        <h1 className="text-[22px] font-semibold tracking-[-0.015em]">{title}</h1>
        <p className="mt-1.5 mb-7 text-[14px] leading-relaxed text-ink-2">{subtitle}</p>
        {children}
      </div>
    </div>
  );
}

export function AuthField({ label, ...props }: { label: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="mb-4 block">
      <span className="mb-1.5 block text-[13px] font-medium">{label}</span>
      <input {...props} className={cx(inputClass, "h-9")} />
    </label>
  );
}

function Login({ google, setup }: { google: boolean; setup: boolean }) {
  const brandName = useMe().data?.brand.name ?? "Agentic PM";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = encodeURIComponent(new URLSearchParams(location.search).get("next") ?? location.pathname);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(setup ? "/auth/setup" : "/auth/login", setup ? { name, email, password } : { email, password });
      afterSignIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
      setBusy(false);
    }
  };

  return (
    <AuthCard
      title={setup ? "Set up your workspace" : `Sign in to ${brandName}`}
      subtitle={
        setup
          ? "Create the first account. You'll be the admin and can invite your team and connect agents."
          : "The task tracker your people and agents share."
      }
    >
      <form onSubmit={submit}>
        {setup && <AuthField label="Your name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />}
        <AuthField label="Work email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus={!setup} />
        <AuthField
          label="Password"
          type="password"
          autoComplete={setup ? "new-password" : "current-password"}
          minLength={setup ? 8 : undefined}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {error && <p className="mb-4 text-[13px] text-[#c4312b]">{error}</p>}
        <Button variant="primary" className="h-9 w-full" disabled={busy}>
          {busy ? "Signing in…" : setup ? "Create admin account" : "Sign in"}
        </Button>
      </form>
      {google && (
        <a href={`/auth/google?next=${next}`} className="mt-3 block">
          <Button className="h-9 w-full">Continue with Google</Button>
        </a>
      )}
      {!setup && <p className="mt-6 text-[13px] text-ink-3">No account, or forgot your password? Ask a workspace admin for a link.</p>}
    </AuthCard>
  );
}
