import { ReviewsPanel } from "./ReviewsPanel";
import { AssemblyTree } from "./AssemblyTree";
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  File,
  FileBox,
  Files,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  LayoutGrid,
  LockKeyhole,
  LogOut,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Undo2,
  Users,
  X,
  LoaderCircle,
  AlertCircle,
  Plane,
  Box,
  CheckCheck,
} from "lucide-react";
import "./style.css";
import "./dark.css";
const ModelPreview = React.lazy(() =>
  import("./ModelPreview").then((m) => ({ default: m.ModelPreview })),
);
import { BranchGraph } from "./BranchGraph";
import { browserImport } from "./browserImport";
import { ProjectSwitcher } from "./ProjectSwitcher";

declare global {
  interface Window {
    forge?: {
      call: (action: string, ...args: any[]) => Promise<any>;
      onProgress?: (callback: (data: any) => void) => () => void;
    };
  }
}
type User = { id: string; name: string; email: string; role: string };
type Project = {
  id: string;
  name: string;
  description: string;
  revision: number;
  fileCount: number;
  root_id: string;
  branch: string;
};
type CadFile = {
  id: string;
  path: string;
  hash: string;
  size: number;
  version: number;
  updated: string;
  authorName: string;
  lockUser: string | null;
  lockName: string | null;
  lockDevice: string | null;
  lockTime: string | null;
};
type Modal =
  | "project"
  | "folder"
  | "checkin"
  | "undo"
  | "users"
  | "settings"
  | "help"
  | "recovery"
  | "deleteFile"
  | "assemblyCheckout"
  | "presence"
  | "deleteProject"
  | "branch"
  | null;

async function call(action: string, ...args: any[]) {
  if (window.forge) return window.forge.call(action, ...args);
  if (action === "resume") {
    if (localStorage.getItem("forge:signed-out")) {
      try {
        const r = await fetch("/api/logout", {
          method: "POST",
          headers: { "X-Forge-Client": "browser" },
          signal: AbortSignal.timeout(3000),
        });
        if (r.ok || r.status === 401)
          localStorage.removeItem("forge:signed-out");
      } catch {}
      return null;
    }
    const r = await fetch("/api/me");
    if (r.status === 401) return null;
    if (!r.ok) throw Error("Could not restore session");
    return r.json();
  }
  if (action === "connection")
    return {
      server: location.origin,
      device: "browser-preview",
      workspace: "Desktop app required",
      hosting: false,
    };
  if (action === "api") {
    const [route, method = "GET", body] = args;
    if (route === "/logout") {
      localStorage.setItem("forge:signed-out", "1");
      try {
        const r = await fetch("/api/logout", {
          method: "POST",
          headers: { "X-Forge-Client": "browser" },
          signal: AbortSignal.timeout(3000),
        });
        if (r.ok || r.status === 401)
          localStorage.removeItem("forge:signed-out");
        return { ok: true, remoteRevoked: r.ok || r.status === 401 };
      } catch {
        return { ok: true, remoteRevoked: false };
      }
    }
    const r = await fetch("/api" + route, {
      method,
      headers: {
        "Content-Type": "application/json",
        "X-Forge-Client": "browser",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    const result = await r.json();
    if (!r.ok) {
      const e: any = Error(result.error);
      e.status = r.status;
      throw e;
    }
    if (route === "/login") localStorage.removeItem("forge:signed-out");

    return result;
  }
  if (action === "status") return {};
  if (action === "workspaceStatus") return { files: {}, missingFolders: 0, pendingCheckin: false };
  throw Error("Use the Windows app for local file operations.");
}
const api = (route: string, method = "GET", body?: any) =>
  call("api", route, method, body);
const initials = (s: string) =>
  s
    .split(" ")
    .map((x) => x[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
const size = (n: number) =>
  n < 1024
    ? n + " B"
    : n < 1048576
      ? (n / 1024).toFixed(0) + " KB"
      : (n / 1048576).toFixed(1) + " MB";
const date = (s: string) =>
  new Date(s).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
function Brand() {
  return (
    <div className="brand">
      <img className="brand-logo" src="./uav-forge-logo.png" alt="UAV Forge" />
      <small>CAD Vault</small>
    </div>
  );
}
function App() {
  const [user, setUser] = useState<User | null>(null),
    [presence, setPresence] = useState<any[]>([]),
    [deleteName, setDeleteName] = useState(""),
    [setup, setSetup] = useState(false),
    [connection, setConnection] = useState<any>({}),
    [serverInput, setServerInput] = useState(""),
    [projects, setProjects] = useState<Project[]>([]),
    [project, setProject] = useState<Project | null>(null),
    [files, setFiles] = useState<CadFile[]>([]),
    [folders, setFolders] = useState<string[]>([]),
    [category, setCategory] = useState("all"),
    [assemblyPlan, setAssemblyPlan] = useState<any>(null),
    [assemblyIds, setAssemblyIds] = useState<string[]>([]),
    [structureRoot, setStructureRoot] = useState<CadFile | null>(null),
    [reviewsOpen, setReviewsOpen] = useState(false),
    [deletedFiles, setDeletedFiles] = useState<any[]>([]),
    [reviewCount, setReviewCount] = useState(0),
    [catalog, setCatalog] = useState<any>(null),
    [transfer, setTransfer] = useState<any>(null),
    [panelWidth, setPanelWidth] = useState(
      () => Number(localStorage.getItem("forge:panel-width")) || 400,
    ),
    [activity, setActivity] = useState<any[]>([]),
    [commits, setCommits] = useState<any[]>([]),
    [history, setHistory] = useState<any[]>([]),
    [local, setLocal] = useState<Record<string, string>>({}),
    [selected, setSelected] = useState<string[]>([]),
    [folder, setFolder] = useState(""),
    [view, setView] = useState("files"),
    [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all"),
    [modal, setModal] = useState<Modal>(null),
    [busy, setBusy] = useState(""),
    [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(
      null,
    ),
    [refreshKey, setRefreshKey] = useState(0),
    [online, setOnline] = useState(true),
    [users, setUsers] = useState<any[]>([]),
    [detailTab, setDetailTab] = useState("details");
  useEffect(() => {
    if (!user) {
      setPresence([]);
      return;
    }
    let active = true;
    const beat = () =>
      api("/presence", "POST")
        .then((list) => {
          if (active) setPresence(list);
        })
        .catch(() => {
          if (active) setPresence([]);
        });
    beat();
    const timer = setInterval(beat, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [user?.id]);
  async function refreshReviews() {
    if (user) {
      const items = await api("/reviews");
      setReviewCount(items.filter((r: any) => r.unread).length);
    }
  }
  useEffect(() => {
    if (!user) {
      setReviewCount(0);
      setReviewsOpen(false);
      return;
    }
    refreshReviews().catch(() => {});
    const timer = setInterval(() => refreshReviews().catch(() => {}), 15000);
    return () => clearInterval(timer);
  }, [user?.id]);
  const chosen = files.filter((f) => selected.includes(f.id)),
    focus = chosen[0],
    owned = (f: CadFile) =>
      f.lockUser === user?.id && f.lockDevice === connection.device;
  const activeProject = useRef(project?.id);
  const pendingFolder = useRef<string | null>(null);
  const loadedProject = useRef<string | null>(null);
  const refreshSequence = useRef(0);
  const [syncInfo, setSyncInfo] = useState({ missingFolders: 0, pendingCheckin: false });
  activeProject.current = project?.id;
  useEffect(() => window.forge?.onProgress?.(setTransfer), []);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) setModal(null);
      if (
        e.key === "/" &&
        !modal &&
        !(e.target instanceof HTMLInputElement) &&
        !(e.target instanceof HTMLTextAreaElement)
      ) {
        e.preventDefault();
        document
          .querySelector<HTMLInputElement>('input[aria-label="Search files"]')
          ?.focus();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [modal, busy]);
  const notify = (text: string, error = false) => setNotice({ text, error });
  async function run(label: string, fn: () => Promise<any>) {
    setBusy(label);
    try {
      await fn();
    } catch (e: any) {
      notify(e.message, true);
    } finally {
      setBusy("");
      setTransfer(null);
    }
  }
  async function health() {
    try {
      const c = await call("connection");
      setConnection(c);
      setServerInput(c.server);
      if (!c.server) {
        setOnline(false);
        return;
      }
      const h = await api("/health");
      setSetup(h.setup);
      if (!h.setup) setUser(await call("resume"));
      setOnline(true);
    } catch (e: any) {
      setOnline(false);
      notify(
        "Could not connect to the host. Check its address and Tailscale connection.",
        true,
      );
    }
  }
  useEffect(() => {
    health();
  }, []);
  async function loadProjects() {
    const list = await api("/projects");
    setProjects(list);
    setProject((p) =>
      p
        ? list.find((x: Project) => x.id === p.id) || list[0]
        : list.find(
            (x: Project) =>
              x.id ===
              localStorage.getItem("forge:last-project:" + connection.server),
          ) ||
          list[0] ||
          null,
    );
  }
  async function planAssembly() {
    if (!project || !focus) return;
    await run("Preparing assembly checkout", async () => {
      const snap = await api("/projects/" + project.id + "/snapshot");
      let refs: any = {};
      try {
        const c = await api("/projects/" + project.id + "/catalog");
        if (c.status === "ready") refs = c.references || {};
      } catch {}
      const candidates = snap.files.filter((f: CadFile) =>
        /[.](sldasm|sldprt|slddrw)$/i.test(f.path),
      );
      const byPath = new Map<string, CadFile>(
        candidates.map((f: CadFile) => [f.path.toLowerCase(), f]),
      );
      const visited = new Set<string>(),
        missing: string[] = [],
        unknown: string[] = [];
      const visit = (f: CadFile) => {
        if (visited.has(f.id)) return;
        visited.add(f.id);
        if (!/[.]sldasm$/i.test(f.path)) return;
        const key = Object.keys(refs).find(
          (k) => k.toLowerCase() === f.path.toLowerCase(),
        );
        if (!key) {
          unknown.push(f.path);
          return;
        }
        for (const name of refs[key]) {
          const child = byPath.get(String(name).toLowerCase());
          if (child) visit(child);
          else missing.push(String(name));
        }
      };
      const root = candidates.find((f: CadFile) => f.id === focus.id);
      if (!root) throw Error("Assembly no longer available");
      visit(root);
      setAssemblyIds([...visited]);
      setAssemblyPlan({
        projectId: project.id,
        root,
        candidates,
        missing,
        unknown,
      });
      setModal("assemblyCheckout");
    });
  }
  async function refreshAll() {
    try {
      if (project) await refresh(project.id);
      else await loadProjects();
      setPresence(await api("/presence", "POST"));
      if (user?.role === "admin") setUsers(await api("/users"));
      if (focus) setHistory(await api("/files/" + focus.id + "/history"));
      setRefreshKey((k) => k + 1);
      setOnline(true);
      notify("Content refreshed");
    } catch (e) {
      setOnline(false);
      throw e;
    }
  }
  async function refresh(id = project?.id) {
    if (!id) return;
    const sequence = ++refreshSequence.current;
    const list = await api("/projects");
    if (activeProject.current !== id || sequence !== refreshSequence.current) return;
    setProjects(list);
    if (!list.some((p: Project) => p.id === id)) {
      setProject(list[0] || null);
      setFiles([]);
      setFolders([]);
      return;
    }
    const [snap, events, revisions] = await Promise.all([
      api("/projects/" + id + "/snapshot"),
      api("/projects/" + id + "/activity"),
      api("/projects/" + id + "/history"),
    ]);
    const statuses = await call("workspaceStatus", id, snap.files, snap.folders);
    if (activeProject.current !== id || sequence !== refreshSequence.current) return;
    loadedProject.current = id;
    setFiles(snap.files);
    setFolders(snap.folders);
    setActivity(events);
    setCommits(revisions);
    setProject((p) => (p?.id === id ? { ...p, ...snap.project } : p));
    setLocal(statuses.files);
    setSyncInfo({ missingFolders: statuses.missingFolders, pendingCheckin: statuses.pendingCheckin });
    setOnline(true);
  }
  useEffect(() => {
    if (user) loadProjects().catch((e) => notify(e.message, true));
  }, [user]);
  useEffect(() => {
    loadedProject.current = null;
    setStructureRoot(null);
    setDetailTab("details");
    setSelected([]);
    setCategory("all");
    setCatalog(null);
    setFiles([]);
    setFolder(
      pendingFolder.current ??
        localStorage.getItem("forge:folder:" + project?.id) ??
        "",
    );
    pendingFolder.current = null;
    if (project)
      localStorage.setItem(
        "forge:last-project:" + connection.server,
        project.id,
      );
    if (project) refresh(project.id).catch((e) => notify(e.message, true));
  }, [project?.id]);
  useEffect(() => {
    if (project && loadedProject.current === project.id)
      localStorage.setItem("forge:folder:" + project.id, folder);
  }, [folder, project?.id, files.length]);
  useEffect(() => {
    if (!user || !project) return;
    let stopped = false,
      timer: any;
    const poll = async () => {
      try {
        const c = await api("/projects/" + project.id + "/catalog");
        if (stopped) return;
        setCatalog(c);
        if (c.status === "queued" || c.status === "generating")
          timer = setTimeout(poll, 3000);
      } catch {
        if (!stopped) setCatalog({ status: "failed" });
      }
    };
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [user?.id, project?.id, project?.revision]);
  useEffect(() => {
    if (!user || !project) return;
    const timer = setInterval(
      () => refresh().catch(() => setOnline(false)),
      15000,
    );
    return () => clearInterval(timer);
  }, [user, project?.id]);
  useEffect(() => {
    let cancelled = false;
    if (focus)
      api("/files/" + focus.id + "/history")
        .then((items) => {
          if (!cancelled) setHistory(items);
        })
        .catch(() => {
          if (!cancelled) setHistory([]);
        });
    else setHistory([]);
    return () => {
      cancelled = true;
    };
  }, [focus?.id, files]);
  async function signIn(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    if (!connection.server) {
      await run("Connecting", async () => {
        await call("connect", d.server);
        await health();
      });
      return;
    }
    await run(setup ? "Creating your vault" : "Signing in", async () => {
      if (setup) await api("/setup", "POST", d);
      const r = await api("/login", "POST", d);
      setUser(r.user);
      setSetup(false);
      setNotice(null);
    });
  }
  async function action(kind: string) {
    if (!project) return;
    await run(
      (
        {
          sync: "Getting latest files",
          checkout: "Checking out file",
          open: "Opening in SOLIDWORKS",
          import: "Importing files",
          importFolder: "Importing project folder",
        } as any
      )[kind] || "Working",
      async () => {
        if (kind === "sync") {
          await call("sync", project.id, files);
          notify("Workspace updated. Your local edits are protected.");
        }
        if (kind === "checkout") {
          await call("checkout", project.id, focus);
          notify("Checked out to you. The local file is now editable.");
        }
        if (kind === "open") await call("open", project.id, focus);
        if (kind === "import" || kind === "importFolder") {
          const r = window.forge
            ? await call("import", project.id, kind === "importFolder", folder)
            : await browserImport(
                project.id,
                kind === "importFolder",
                folder,
                api,
                setTransfer,
              );
          if (!r.cancelled)
            notify(
              `${r.count} files imported with their original folder paths.${window.forge ? " Click Get Latest to download them." : ""}`,
            );
        }
        await refresh();
        await loadProjects();
      },
    );
  }
  async function submitModal(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.currentTarget));
    await run("Saving", async () => {
      if (modal === "project") {
        const p = await api("/projects", "POST", d);
        await loadProjects();
        setProject(p);
        setView("files");
      }
      if (modal === "folder") {
        await api("/projects/" + project!.id + "/folders", "POST", {
          path: folder ? folder + "/" + d.name : d.name,
        });
        await refresh();
      }
      if (modal === "checkin") {
        if (!String(d.message || "").trim())
          throw Error("Enter a check-in message");
        const result = await call("checkin", project!.id, chosen, d.message);
        await refresh();
        setSelected([]);
        notify(
          result?.recovered
            ? "Previous check-in recovered. Any newer local edits are still preserved."
            : "Changes checked in. Files are read-only again.",
        );
      }
      if (modal === "users") {
        await api("/users", "POST", d);
        setUsers(await api("/users"));
        notify("Team member created. Share their credentials privately.");
        return;
      }
      setModal(null);
    });
  }
  const allFolders = Array.from(
    new Set([
      ...folders,
      ...files.flatMap((f) => {
        const p = f.path.split("/");
        return p.slice(0, -1).map((_, i) => p.slice(0, i + 1).join("/"));
      }),
    ]),
  ).sort();
  const visible = files.filter(
    (f) =>
      (view !== "mine" || owned(f)) &&
      (category === "all" || fileCategory(f) === category) &&
      (!folder || f.path.startsWith(folder + "/")) &&
      f.path.toLowerCase().includes(query.toLowerCase()) &&
      (filter === "all" ||
        (filter === "available"
          ? !f.lockUser
          : filter === "mine"
            ? owned(f)
            : !!f.lockUser)),
  );
  function fileCategory(f: CadFile) {
    const ext = f.path.split(".").pop()?.toLowerCase();
    if (ext === "sldprt") return "parts";
    if (ext === "slddrw") return "drawings";
    if (ext === "sldasm") {
      if (catalog?.status !== "ready") return "assemblies";
      const referenced = new Set(
        (Object.values(catalog.references || {}).flat() as string[]).map((s) =>
          s.toLowerCase(),
        ),
      );
      return referenced.has(f.path.toLowerCase()) ? "subassemblies" : "masters";
    }
    return "other";
  }
  function switchProject(p: Project, targetFolder?: string) {
    pendingFolder.current =
      p.id !== project?.id ? (targetFolder ?? null) : null;
    if (p.id === project?.id && targetFolder !== undefined)
      setFolder(targetFolder);
    setQuery("");
    setView("files");
    setProject(p);
  }
  const pendingDownloads = files.filter(f =>
    local[f.id] === "Not downloaded" || local[f.id] === "Update available",
  ).length;
  const hasLocalChanges = files.some(f =>
    local[f.id] === "Modified" || local[f.id] === "Untracked local",
  );
  const syncReady = online && !!project && loadedProject.current === project.id;
  const untracked = files.some(f => local[f.id] === "Untracked local");
  const canSync = syncReady && (syncInfo.pendingCheckin || pendingDownloads > 0 || syncInfo.missingFolders > 0 || untracked);
  const syncLabel = !online ? "Offline" : !syncReady ? "Checking files…"
    : syncInfo.pendingCheckin ? "Recover check-in" : pendingDownloads ? `Get Latest (${pendingDownloads})`
    : syncInfo.missingFolders ? "Get folders" : untracked ? "Reconcile local files"
    : hasLocalChanges ? "Local changes" : !files.length && !folders.length ? "No files" : "Up to date";
  const title =
    view === "mine"
      ? "My checkouts"
      : view === "activity"
        ? "Project history"
        : folder
          ? folder.split("/").pop()
          : project?.name || "Projects";
  return (
    <>
      <div className="app-shell">
        <aside className="sidebar">
          <Brand />
          <div className="team-label">
            <span className="team-icon">UCI</span>
            <div>
              UAV Forge<small>CAD files</small>
            </div>
            <ChevronDown size={14} />
          </div>
          <div className="nav-label">WORKSPACE</div>
          <nav>
            <button
              className={view === "files" ? "active" : ""}
              onClick={() => {
                setView("files");
                setFolder("");
              }}
            >
              <LayoutGrid size={17} />
              Project files
            </button>
            <button
              className={view === "mine" ? "active" : ""}
              onClick={() => {
                setView("mine");
                setFolder("");
              }}
            >
              <LockKeyhole size={17} />
              My checkouts
              <span className="nav-count">{files.filter(owned).length}</span>
            </button>
            <button
              className={view === "activity" ? "active" : ""}
              onClick={() => setView("activity")}
            >
              <History size={17} />
              History
            </button>
          </nav>
          <div className="nav-label projects-label">
            PROJECTS
            <button
              title="New project"
              onClick={() => user && setModal("project")}
            >
              <Plus size={15} />
            </button>
          </div>
          <div className="project-nav">
            {projects.map((p) => (
              <button
                key={p.id}
                className={p.id === project?.id ? "selected" : ""}
                onClick={() => {
                  setProject(p);
                  setView("files");
                }}
              >
                <Folder size={16} />
                <span>{p.name}</span>
                {p.id === project?.id && <span className="gold-dot" />}
              </button>
            ))}
            {!projects.length && (
              <p className="sidebar-empty">
                No projects yet.
                <br />
              </p>
            )}
          </div>
          {project && (
            <>
              <div className="nav-label">FOLDERS</div>
              <div className="category-nav" aria-label="CAD categories">
                {[
                  ["all", "All types"],
                  ["parts", "Parts"],
                  ["masters", "Top-level assemblies"],
                  ["subassemblies", "Subassemblies"],
                  ["assemblies", "Assemblies · analyzing"],
                  ["drawings", "Drawings"],
                  ["other", "Other files"],
                ]
                  .filter(
                    ([key]) =>
                      key === "all" ||
                      files.some((f) => fileCategory(f) === key),
                  )
                  .map(([key, label]) => (
                    <button
                      key={key}
                      className={category === key ? "active" : ""}
                      onClick={() => {
                        setCategory(key);
                        setFolder("");
                        setView("files");
                      }}
                    >
                      {label}
                      <span>
                        {key === "all"
                          ? files.length
                          : files.filter((f) => fileCategory(f) === key).length}
                      </span>
                    </button>
                  ))}
              </div>
              {catalog?.status === "failed" && (
                <p className="category-note">
                  Assembly grouping unavailable. Parts and drawings are grouped
                  by type.
                </p>
              )}
              <div className="folder-nav">
                <button
                  className={!folder ? "current" : ""}
                  onClick={() => {
                    setFolder("");
                    setView("files");
                  }}
                >
                  <FolderOpen size={15} />
                  All files
                </button>
                {allFolders.map((f) => (
                  <button
                    key={f}
                    className={folder === f ? "current" : ""}
                    style={{
                      paddingLeft:
                        14 + Math.min(f.split("/").length - 1, 3) * 12,
                    }}
                    onClick={() => {
                      setFolder(f);
                      setView("files");
                    }}
                  >
                    <Folder size={14} />
                    <span>{f.split("/").pop()}</span>
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="sidebar-bottom">
            <button onClick={() => setModal("help")}>
              <CircleHelp size={16} />
              Quick start
              <ArrowUpRight size={14} />
            </button>
            <button onClick={() => setModal("settings")}>
              <Settings2 size={16} />
              Connection & settings
            </button>
            {user && (
              <div className="user-card">
                <div className="avatar">{initials(user.name)}</div>
                <div>
                  {user.name}
                  <small>
                    {user.role === "admin" ? "Workspace admin" : "Team member"}
                  </small>
                </div>
                <button
                  title="Sign out"
                  onClick={() =>
                    run("Signing out", async () => {
                      const result = await api("/logout", "POST");
                      if (result.remoteRevoked === false)
                        notify(
                          "Signed out on this computer. The host was unreachable, so its session could not be revoked.",
                        );
                      setUser(null);
                      setProjects([]);
                      setProject(null);
                      setFiles([]);
                      setSelected([]);
                    })
                  }
                >
                  <LogOut size={16} />
                </button>
              </div>
            )}
          </div>
        </aside>
        <main>
          <header className="topbar">
            <div>
              <ProjectSwitcher
                projects={projects}
                project={project}
                onSelect={switchProject}
                api={api}
                onBranch={() => setModal("branch")}
                onCreate={user ? () => setModal("project") : undefined}
                onRecovery={
                  user?.role === "admin" && project
                    ? () =>
                        run("Loading recovery bin", async () => {
                          setDeletedFiles(
                            await api("/projects/" + project.id + "/recovery"),
                          );
                          setModal("recovery");
                        })
                    : undefined
                }
                onDelete={
                  user?.role === "admin" && project?.branch === "main"
                    ? () => {
                        setDeleteName("");
                        setModal("deleteProject");
                      }
                    : undefined
                }
              />
            </div>
            <div className="top-right">
              {user && (
                <button
                  className="secondary"
                  onClick={() => setReviewsOpen(true)}
                >
                  Reviews{reviewCount > 0 ? " (" + reviewCount + ")" : ""}
                </button>
              )}
              {user && (
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() => run("Refreshing", refreshAll)}
                  title="Reload projects, files, locks and history"
                >
                  <RefreshCw size={15} /> Refresh
                </button>
              )}
              {user && window.forge && !connection.hosting && (
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() =>
                    run("Checking for updates", async () => {
                      const result = await call("update");
                      notify(result.message);
                    })
                  }
                >
                  Check for updates
                </button>
              )}
              {user && (
                <button
                  className="secondary"
                  onClick={() => setModal("presence")}
                >
                  {presence.filter((p) => p.online).length} online
                </button>
              )}
              <span className="prototype-tag">PROTOTYPE 0.2</span>
              <span className={"connection " + (!online ? "offline" : "")}>
                <i />
                {online ? "Host connected" : "Host offline"}
              </span>
              {user?.role === "admin" && (
                <button
                  className="icon-button"
                  title="Manage team"
                  aria-label="Team accounts"
                  onClick={() =>
                    run("Loading team", async () => {
                      setUsers(await api("/users"));
                      setModal("users");
                    })
                  }
                >
                  <Users size={18} /> Team accounts
                </button>
              )}
            </div>
          </header>
          {!user ? (
            <section className="onboarding">
              <div className="onboarding-art">
                <img
                  className="login-logo"
                  src="./uav-forge-logo.png"
                  alt="UAV Forge"
                />
                <h1>CAD Vault</h1>
                <p>Files, versions, and checkouts.</p>
              </div>
              <form className="login-panel" onSubmit={signIn}>
                <span className="eyebrow">UAV FORGE</span>
                <h2>
                  {!connection.server
                    ? "Connect to host"
                    : setup
                      ? "Set up your vault"
                      : "Sign in"}
                </h2>
                <p>
                  {!connection.server
                    ? "Enter the address provided by your team’s host administrator."
                    : setup
                      ? "Create the first administrator account on this host."
                      : "Use your team account."}
                </p>
                {!connection.server ? (
                  <label>
                    Team server address
                    <input
                      name="server"
                      type="url"
                      required
                      placeholder="https://forge.your-tailnet.ts.net"
                    />
                  </label>
                ) : (
                  <>
                    {setup && (
                      <label>
                        Full name
                        <input
                          name="name"
                          required
                          placeholder="Your name"
                          autoComplete="name"
                        />
                      </label>
                    )}
                    <label>
                      Email address
                      <input
                        name="email"
                        type="email"
                        required
                        placeholder="you@uci.edu"
                        autoComplete="username"
                      />
                    </label>
                    <label>
                      Password
                      <input
                        name="password"
                        type="password"
                        minLength={10}
                        required
                        placeholder={
                          setup
                            ? "At least 10 characters"
                            : "Enter your password"
                        }
                        autoComplete={
                          setup ? "new-password" : "current-password"
                        }
                      />
                    </label>
                  </>
                )}
                {connection.server && (
                  <label className="remember-login">
                    <input type="checkbox" name="remember" /> Stay signed in for
                    30 days
                  </label>
                )}
                <button
                  className="primary large"
                  disabled={!!busy || (!online && !!connection.server)}
                >
                  {busy ? (
                    <LoaderCircle className="spin" size={17} />
                  ) : (
                    <ArrowUpRight size={17} />
                  )}{" "}
                  {!connection.server
                    ? "Connect to host"
                    : setup
                      ? "Create workspace"
                      : "Sign in to vault"}
                </button>
                <div className="login-foot">
                  <ShieldCheck size={16} />
                  <span>Private team access through Tailscale</span>
                </div>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setModal("settings")}
                >
                  Connect to a different host <ArrowUpRight size={13} />
                </button>
              </form>
            </section>
          ) : (
            <>
              <section className="page-head">
                <div>
                  <div className="eyebrow">
                    ENGINEERING WORKSPACE <span>/</span> MAIN
                  </div>
                  <h1>{title}</h1>
                  <p>
                    {view === "mine"
                      ? "Files checked out by you."
                      : view === "activity"
                        ? "Project change history."
                        : project?.description || "Project files and versions."}
                  </p>
                </div>
                <div className="head-actions">
                  <span className="branch">
                    <span className="gold-dot" />
                    {project?.branch || "main"}
                    <LockKeyhole size={12} />
                  </span>
                  {project ? window.forge && (
                    <button
                      className={canSync ? "primary" : "secondary"}
                      onClick={() => action("sync")}
                      disabled={!!busy || !canSync}
                      title={hasLocalChanges ? "Local edits are protected during sync." : "Local file status for this branch"}
                    >
                      {syncLabel === "Up to date" ? <Check size={16} /> : <ArrowDownToLine size={16} />}
                      {syncLabel}
                    </button>
                  ) : (
                    <button
                      className="primary"
                      onClick={() => setModal("project")}
                    >
                      <Plus size={16} />
                      New project
                    </button>
                  )}
                </div>
              </section>
              {!project ? (
                <section className="welcome-project">
                  <h2>No projects yet</h2>
                  <p>
                    Create a project, import a complete CAD folder, and bring
                    your team into the same workspace.
                  </p>
                  <button
                    className="primary"
                    onClick={() => setModal("project")}
                  >
                    <Plus size={16} />
                    Create your first project
                  </button>
                  <div className="welcome-steps">
                    <span>
                      <span>01</span>Create a project
                    </span>
                    <span>
                      <span>02</span>Import your CAD
                    </span>
                    <span>
                      <span>03</span>Check out and edit
                    </span>
                  </div>
                </section>
              ) : view === "activity" ? (
                <section className="activity-page">
                  <div className="section-title">
                    <History size={17} />
                    <h3>Check-in history</h3>
                    <span>Main and all test branches</span>
                  </div>
                  <BranchGraph
                    key={refreshKey}
                    project={project}
                    api={api}
                    onOpen={(id) => {
                      run("Opening branch", async () => {
                        const list = await api("/projects");
                        setProjects(list);
                        const p = list.find((p: Project) => p.id === id);
                        if (!p)
                          throw Error("This branch is no longer available");
                        switchProject(p);
                        setView("activity");
                      });
                    }}
                  />
                  <div className="section-title">
                    <History size={17} />
                    <h3>Activity</h3>
                    <span>Latest {activity.length} events</span>
                  </div>
                  {activity.map((a) => (
                    <div className="activity-row" key={a.id}>
                      <div className="avatar">{initials(a.authorName)}</div>
                      <div>
                        <strong>{a.authorName}</strong> {a.action}
                        <p>{a.detail}</p>
                      </div>
                      <time>{date(a.created)}</time>
                    </div>
                  ))}
                </section>
              ) : (
                <>
                  {project.branch !== "main" && (
                    <div className="branch-notice">
                      Test branch · Changes stay here. Return to main and check
                      out files to make production changes.
                    </div>
                  )}
                  {!window.forge && (
                    <div className="branch-notice">
                      Browser mode: import and browse here. Use the Windows app
                      to Get Latest, check out files and open SOLIDWORKS.
                    </div>
                  )}
                  <section className="project-strip">
                    <div>
                      <span className="strip-icon">
                        <Plane size={21} />
                      </span>
                      <div>
                        <strong>Project files</strong>
                        <span>
                          Check out to edit. Check in to save a new version.
                        </span>
                      </div>
                    </div>
                    <span className="strip-meta">
                      {files.length} FILES
                      <span /> {files.filter((f) => f.lockUser).length} CHECKED
                      OUT
                    </span>
                  </section>
                  <div className="vault-layout">
                    <section className="file-panel">
                      <div className="file-toolbar">
                        <div className="search">
                          <Search size={16} />
                          <input
                            aria-label="Search files"
                            placeholder="Search files…"
                            value={query}
                            onChange={(e) => setQuery(e.target.value)}
                          />
                          <kbd>/</kbd>
                        </div>
                        <select
                          aria-label="Filter files"
                          value={filter}
                          onChange={(e) => setFilter(e.target.value)}
                        >
                          <option value="all">All statuses</option>
                          <option value="available">Available</option>
                          <option value="mine">My checkouts</option>
                          <option value="locked">Checked out</option>
                        </select>
                        <details className="add-menu">
                          <summary>Add…</summary>
                          <div
                            className="add-menu-content"
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest("button"))
                                e.currentTarget.parentElement?.removeAttribute(
                                  "open",
                                );
                            }}
                          >
                            <small>Destination: {folder || project.name}</small>
                            <button onClick={() => setModal("folder")}>
                              New folder
                            </button>
                            <button
                              className="secondary"
                              disabled={!!busy}
                              onClick={() => action("import")}
                            >
                              <Plus size={15} />
                              Add files
                            </button>
                            <button
                              className="secondary"
                              title="Import complete folder"
                              disabled={!!busy}
                              onClick={() => action("importFolder")}
                            >
                              <ArrowUpFromLine size={16} /> Import folder
                            </button>
                          </div>
                        </details>
                      </div>
                      <div className="file-breadcrumb">
                        <button onClick={() => setFolder("")}>
                          <FolderOpen size={14} />
                          {project.name}
                        </button>
                        {folder && (
                          <>
                            <ChevronRight size={12} />
                            {folder.split("/").map((part, i) => (
                              <button
                                key={i}
                                onClick={() =>
                                  setFolder(
                                    folder
                                      .split("/")
                                      .slice(0, i + 1)
                                      .join("/"),
                                  )
                                }
                              >
                                {part}
                                {i < folder.split("/").length - 1 ? " /" : ""}
                              </button>
                            ))}
                          </>
                        )}
                        <span className="file-total">
                          {visible.length} files
                        </span>
                        <button
                          title="New folder"
                          onClick={() => setModal("folder")}
                        >
                          <FolderPlus size={15} /> New folder
                        </button>
                      </div>
                      {selected.length > 0 && (
                        <div className="selection-bar">
                          <span>{selected.length} selected</span>
                          <button
                            disabled={
                              !!busy || chosen.length !== 1 || !!focus?.lockUser
                            }
                            onClick={() => action("checkout")}
                          >
                            <LockKeyhole size={13} />
                            Check out
                          </button>
                          <button
                            disabled={!!busy || !chosen.every(owned)}
                            onClick={() => setModal("checkin")}
                          >
                            <ArrowUpFromLine size={13} />
                            Check in
                          </button>
                          <button
                            className="selection-clear"
                            onClick={() => setSelected([])}
                          >
                            <X size={14} />
                          </button>
                        </div>
                      )}
                      <div className="table-scroll">
                        <table>
                          <thead>
                            <tr>
                              <th className="check-cell">
                                <input
                                  type="checkbox"
                                  aria-label="Select all files"
                                  checked={
                                    visible.length > 0 &&
                                    visible.every((f) =>
                                      selected.includes(f.id),
                                    )
                                  }
                                  onChange={(e) =>
                                    setSelected(
                                      e.target.checked
                                        ? visible.map((f) => f.id)
                                        : [],
                                    )
                                  }
                                />
                              </th>
                              <th>
                                NAME <ChevronDown size={11} />
                              </th>
                              <th>STATUS</th>
                              <th>VERSION</th>
                              <th>UPDATED</th>
                            </tr>
                          </thead>
                          <tbody>
                            {!query &&
                              category === "all" &&
                              view === "files" &&
                              allFolders
                                .filter(
                                  (f) =>
                                    f.startsWith(folder ? folder + "/" : "") &&
                                    f.split("/").length ===
                                      (folder
                                        ? folder.split("/").length + 1
                                        : 1),
                                )
                                .map((f) => (
                                  <tr
                                    key={"folder:" + f}
                                    onDoubleClick={() => {
                                      setFolder(f);
                                      setSelected([]);
                                    }}
                                  >
                                    <td>
                                      <Folder size={16} />
                                    </td>
                                    <td colSpan={4}>
                                      <button
                                        className="folder-row-button"
                                        onClick={() => {
                                          setFolder(f);
                                          setSelected([]);
                                        }}
                                      >
                                        {f.split("/").pop()}{" "}
                                        <ChevronRight size={13} />
                                      </button>
                                    </td>
                                  </tr>
                                ))}
                            {visible.map((f) => (
                              <tr
                                key={f.id}
                                className={
                                  selected.includes(f.id) ? "row-selected" : ""
                                }
                                onClick={() => {
                                  setSelected([f.id]);
                                  if (/[.]sldasm$/i.test(f.path)) {
                                    setStructureRoot(f);
                                    setDetailTab("structure");
                                  } else setDetailTab("details");
                                }}
                                onDoubleClick={() => {
                                  setSelected([f.id]);
                                }}
                              >
                                <td
                                  className="check-cell"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    aria-label={"Select " + f.path}
                                    checked={selected.includes(f.id)}
                                    onChange={(e) =>
                                      setSelected(
                                        e.target.checked
                                          ? [...selected, f.id]
                                          : selected.filter((x) => x !== f.id),
                                      )
                                    }
                                  />
                                </td>
                                <td>
                                  <div className="file-name">
                                    <span
                                      className={
                                        "file-icon " +
                                        (f.path.toLowerCase().endsWith("sldasm")
                                          ? "assembly"
                                          : "")
                                      }
                                    >
                                      <FileBox size={19} />
                                    </span>
                                    <div>
                                      <strong>{f.path.split("/").pop()}</strong>
                                      <small>
                                        {f.path.includes("/")
                                          ? f.path.slice(
                                              0,
                                              f.path.lastIndexOf("/"),
                                            )
                                          : f.path
                                              .split(".")
                                              .pop()
                                              ?.toUpperCase()}{" "}
                                        · {size(f.size)}
                                      </small>
                                    </div>
                                  </div>
                                </td>
                                <td>
                                  <span
                                    className={
                                      "status " +
                                      (owned(f)
                                        ? "mine"
                                        : f.lockUser
                                          ? "locked"
                                          : "available")
                                    }
                                  >
                                    {f.lockUser ? (
                                      <LockKeyhole size={11} />
                                    ) : (
                                      <Check size={12} />
                                    )}{" "}
                                    {owned(f)
                                      ? "Checked out by you"
                                      : f.lockUser
                                        ? f.lockName
                                        : "Available"}
                                  </span>
                                  {local[f.id] === "Modified" && (
                                    <small className="modified">
                                      Local changes
                                    </small>
                                  )}
                                  {local[f.id] &&
                                    local[f.id] !== "Modified" &&
                                    local[f.id] !== "Up to date" && (
                                      <small className="local-state">
                                        {local[f.id]}
                                      </small>
                                    )}
                                </td>
                                <td>
                                  <span className="version">v{f.version}</span>
                                </td>
                                <td className="updated-cell">
                                  {date(f.updated)}
                                  <small>{f.authorName}</small>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {!visible.length && (
                          <div className="empty-files">
                            <div className="empty-icon">
                              <Files size={30} />
                            </div>
                            <h3>
                              {files.length
                                ? "No matching files"
                                : "A clean slate. A new possibility."}
                            </h3>
                            <p>
                              {files.length
                                ? "Try another search or status filter."
                                : "Import a complete assembly folder to preserve its structure."}
                            </p>
                            {!files.length && (
                              <button
                                className="secondary"
                                onClick={() => action("importFolder")}
                                disabled={!!busy}
                              >
                                <ArrowUpFromLine size={15} />
                                Import project folder
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="table-footer">
                        <span>
                          <ShieldCheck size={13} />
                          Unchecked files open read-only
                        </span>
                        <button
                          onClick={() =>
                            call("folder", project.id).catch((e) =>
                              notify(e.message, true),
                            )
                          }
                        >
                          Open local folder <ArrowUpRight size={13} />
                        </button>
                      </div>
                    </section>
                    <aside
                      className="details-panel"
                      style={{ width: panelWidth }}
                    >
                      <div
                        className="panel-resize"
                        title="Resize preview panel"
                        onPointerDown={(e) => {
                          e.currentTarget.setPointerCapture(e.pointerId);
                        }}
                        onPointerMove={(e) => {
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            const width = Math.max(
                              320,
                              Math.min(700, window.innerWidth - e.clientX - 28),
                            );
                            setPanelWidth(width);
                            localStorage.setItem(
                              "forge:panel-width",
                              String(width),
                            );
                          }
                        }}
                        onPointerUp={(e) =>
                          e.currentTarget.releasePointerCapture(e.pointerId)
                        }
                      />
                      {focus ? (
                        <>
                          <div className="detail-top">
                            <span className="eyebrow">FILE INSPECTOR</span>
                            <button
                              className="icon-button"
                              onClick={() => setSelected([])}
                              aria-label="Close file inspector"
                            >
                              <X size={15} />
                            </button>
                          </div>
                          {detailTab === "preview" && (
                            <React.Suspense
                              fallback={
                                <div className="preview-empty">
                                  Loading 3D viewer…
                                </div>
                              }
                            >
                              <ModelPreview
                                key={focus.id + ":" + project.revision}
                                file={focus}
                                revision={project.revision}
                                api={api}
                              />
                            </React.Suspense>
                          )}
                          <h3 className="detail-name">
                            {focus.path.split("/").pop()}
                          </h3>
                          <p className="detail-path">{focus.path}</p>
                          {user?.role === "admin" && (
                            <button
                              className="secondary danger"
                              disabled={!!busy || !!focus.lockUser}
                              title={
                                focus.lockUser
                                  ? "Release the checkout first"
                                  : "Delete this file from the current branch"
                              }
                              onClick={() => {
                                setDeleteName("");
                                setModal("deleteFile");
                              }}
                            >
                              Delete file…
                            </button>
                          )}
                          {window.forge &&
                            ["Not downloaded", "Update available"].includes(
                              local[focus.id],
                            ) && (
                              <button
                                className="primary full"
                                disabled={!!busy}
                                onClick={() => action("sync")}
                              >
                                Get latest to open this file
                              </button>
                            )}
                          <button
                            title={
                              !window.forge
                                ? "Use the Windows app to open CAD"
                                : local[focus.id] === "Not downloaded"
                                  ? "Get Latest first"
                                  : "Open the local CAD copy"
                            }
                            className="secondary full"
                            disabled={
                              !!busy ||
                              !window.forge ||
                              local[focus.id] === "Not downloaded"
                            }
                            onClick={() => action("open")}
                          >
                            Open in SOLIDWORKS <ArrowUpRight size={14} />
                          </button>
                          <div className="detail-tabs">
                            {(structureRoot ||
                              /[.]sldasm$/i.test(focus.path)) && (
                              <button
                                className={
                                  detailTab === "structure" ? "active" : ""
                                }
                                onClick={() => {
                                  if (!structureRoot) setStructureRoot(focus);
                                  setDetailTab("structure");
                                }}
                              >
                                Structure
                              </button>
                            )}
                            <button
                              className={
                                detailTab === "preview" ? "active" : ""
                              }
                              onClick={() => setDetailTab("preview")}
                            >
                              Preview
                            </button>
                            <button
                              className={
                                detailTab === "details" ? "active" : ""
                              }
                              onClick={() => setDetailTab("details")}
                            >
                              Details
                            </button>
                            <button
                              className={
                                detailTab === "history" ? "active" : ""
                              }
                              onClick={() => setDetailTab("history")}
                            >
                              History <span>{history.length}</span>
                            </button>
                          </div>
                          {detailTab === "structure" && structureRoot ? (
                            <AssemblyTree
                              key={structureRoot.id + ":" + project.revision}
                              root={structureRoot}
                              files={files}
                              catalog={catalog}
                              onInspect={(f) => {
                                setSelected([f.id]);
                                setDetailTab("details");
                              }}
                            />
                          ) : detailTab === "preview" ? null : detailTab ===
                            "details" ? (
                            <>
                              <dl>
                                <dt>Version</dt>
                                <dd>v{focus.version}</dd>
                                <dt>File size</dt>
                                <dd>{size(focus.size)}</dd>
                                <dt>Local copy</dt>
                                <dd>{local[focus.id] || "Desktop required"}</dd>
                                <dt>Last updated by</dt>
                                <dd>{focus.authorName}</dd>
                                <dt>Checkout owner</dt>
                                <dd>{focus.lockName || "Available"}</dd>
                              </dl>
                              <div
                                className={
                                  "checkout-note " +
                                  (owned(focus) ? "editable" : "")
                                }
                              >
                                <LockKeyhole size={17} />
                                <div>
                                  <strong>
                                    {owned(focus)
                                      ? "Reserved for your work"
                                      : "Read-only by default"}
                                  </strong>
                                  <p>
                                    {owned(focus)
                                      ? "Save and close the file in SOLIDWORKS before checking it in."
                                      : "Check out this file before making changes to the shared design."}
                                  </p>
                                </div>
                              </div>
                              {window.forge &&
                                /[.]sldasm$/i.test(focus.path) && (
                                  <button
                                    className="secondary full"
                                    disabled={!!busy}
                                    onClick={planAssembly}
                                  >
                                    Check out assembly…
                                  </button>
                                )}
                              {owned(focus) ? (
                                <>
                                  <button
                                    className="primary full"
                                    disabled={!!busy}
                                    onClick={() => setModal("checkin")}
                                  >
                                    <ArrowUpFromLine size={15} />
                                    Check in changes
                                  </button>
                                  <button
                                    className="text-button full"
                                    disabled={!!busy}
                                    onClick={() => setModal("undo")}
                                  >
                                    <Undo2 size={14} />
                                    Undo checkout
                                  </button>
                                </>
                              ) : (
                                <button
                                  className="primary full"
                                  disabled={!!busy || !!focus.lockUser}
                                  onClick={() => action("checkout")}
                                >
                                  <LockKeyhole size={14} />
                                  {focus.lockUser
                                    ? "Checked out by " + focus.lockName
                                    : "Check out file"}
                                </button>
                              )}
                              {focus.lockUser &&
                                !owned(focus) &&
                                user.role === "admin" && (
                                  <button
                                    className="text-button full"
                                    onClick={() => {
                                      if (
                                        confirm(
                                          "Release this checkout? The other workspace may still contain unsaved work.",
                                        )
                                      )
                                        run("Releasing checkout", async () => {
                                          await api(
                                            "/files/" + focus.id + "/unlock",
                                            "POST",
                                            {
                                              force: true,
                                              device: connection.device,
                                            },
                                          );
                                          await refresh();
                                        });
                                    }}
                                  >
                                    Admin: release checkout
                                  </button>
                                )}
                            </>
                          ) : (
                            <div className="history-list">
                              {history.map((h) => (
                                <div key={h.id}>
                                  <span className="version">v{h.version}</span>
                                  <strong>{h.message}</strong>
                                  <p>
                                    {h.authorName} · {date(h.created)}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </>
                      ) : (
                        <>
                          <div className="detail-top">
                            <span className="eyebrow">WORKSPACE NOTES</span>
                            <MoreHorizontal size={17} />
                          </div>
                          <div className="inspector-empty">
                            <div className="technical-symbol">
                              <Box size={42} strokeWidth={1} />
                            </div>
                            <h3>The details matter.</h3>
                            <p>
                              Select a file to see its version history, checkout
                              status, and local copy.
                            </p>
                          </div>
                          <div className="mini-activity">
                            <div className="section-title">
                              <Clock3 size={14} />
                              <h4>Latest activity</h4>
                            </div>
                            {activity.slice(0, 4).map((a) => (
                              <div className="mini-event" key={a.id}>
                                <span className="event-dot" />
                                <div>
                                  <strong>{a.authorName}</strong>
                                  <p>{a.action}</p>
                                  <time>{date(a.created)}</time>
                                </div>
                              </div>
                            ))}
                          </div>
                        </>
                      )}
                    </aside>
                  </div>
                </>
              )}
              <footer className="app-footer">
                <span>
                  <span className="gold-dot" />
                  UAV FORGE · UNIVERSITY OF CALIFORNIA, IRVINE
                </span>
                <span>
                  {busy ? (
                    <>
                      <LoaderCircle size={12} className="spin" />
                      {busy}…
                    </>
                  ) : (
                    "Ready"
                  )}
                </span>
              </footer>
            </>
          )}
        </main>
      </div>
      {busy && transfer && (
        <div className="transfer-progress" role="status">
          {transfer.label} · {transfer.done} / {transfer.total} files
          <progress max={transfer.total} value={transfer.done} />
          <small>{transfer.path}</small>
        </div>
      )}
      {notice && (
        <div role="status" className={"toast " + (notice.error ? "error" : "")}>
          <span>
            {notice.error ? (
              <AlertCircle size={19} />
            ) : (
              <CheckCheck size={19} />
            )}
          </span>
          <p>{notice.text}</p>
          <button
            onClick={() => setNotice(null)}
            aria-label="Dismiss notification"
          >
            <X size={16} />
          </button>
        </div>
      )}
      {reviewsOpen && user && (
        <ReviewsPanel
          api={api}
          call={call}
          user={user}
          project={project}
          onClose={() => setReviewsOpen(false)}
          onRead={() => refreshReviews().catch(() => {})}
        />
      )}
      {modal && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !busy) setModal(null);
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="modal-title"
          >
            <button
              className="modal-close icon-button"
              onClick={() => setModal(null)}
              disabled={!!busy}
              aria-label="Close dialog"
            >
              <X size={18} />
            </button>
            <span className="eyebrow">UAV FORGE / DESIGN VAULT</span>
            <h2 id="modal-title">
              {
                {
                  project: "Create a project",
                  folder: "Create a folder",
                  checkin: "Check in your work",
                  undo: "Undo this checkout?",
                  users: "Team accounts",
                  settings: "Connection & settings",
                  help: "Quick start",
                  branch: "Create test branch",
                  deleteProject: "Delete project?",
                  recovery: "Recovery bin",
                  deleteFile: "Delete file?",
                  presence: "Team presence",
                  assemblyCheckout: "Check out assembly",
                }[modal]
              }
            </h2>
            {modal === "assemblyCheckout" && assemblyPlan && (
              <>
                <p>
                  <strong>{assemblyPlan.root.path}</strong>
                </p>
                <p>
                  Choose the parts and subassemblies you need. All selected
                  files are reserved together. Existing checkouts in this
                  workspace stay yours.
                </p>
                <p>
                  Cached references can omit external or unresolved components.
                  Review this list; it is not a dependency-completeness check.
                </p>
                {!!assemblyPlan.unknown.length && (
                  <p role="alert">
                    Dependency data is unavailable for{" "}
                    {assemblyPlan.unknown.join(", ")}. Select the required files
                    below.
                  </p>
                )}
                {!!assemblyPlan.missing.length && (
                  <p role="alert">
                    Missing referenced files: {assemblyPlan.missing.join(", ")}.
                    Import these before checkout.
                  </p>
                )}
                <button
                  className="secondary"
                  disabled={!!busy}
                  onClick={() =>
                    setAssemblyIds(
                      assemblyPlan.candidates.map((f: CadFile) => f.id),
                    )
                  }
                >
                  Select all CAD in this branch
                </button>
                <div
                  className="modal-file-list"
                  style={{ maxHeight: 300, overflowY: "auto" }}
                >
                  {assemblyPlan.candidates.map((f: CadFile) => (
                    <label key={f.id} style={{ display: "flex", gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={assemblyIds.includes(f.id)}
                        disabled={!!busy || f.id === assemblyPlan.root.id}
                        onChange={(e) =>
                          setAssemblyIds((ids) =>
                            e.target.checked
                              ? [...ids, f.id]
                              : ids.filter((id) => id !== f.id),
                          )
                        }
                      />
                      <span>
                        {f.path}
                        {f.lockUser
                          ? owned(f)
                            ? " — Already yours"
                            : " — Locked by " +
                              (f.lockName || "another workspace")
                          : ""}
                      </span>
                    </label>
                  ))}
                </div>
                {assemblyPlan.candidates.some(
                  (f: CadFile) =>
                    assemblyIds.includes(f.id) && f.lockUser && !owned(f),
                ) && (
                  <p role="alert">
                    A selected file is locked elsewhere. Deselect it or wait for
                    its owner.
                  </p>
                )}
                <div className="modal-actions">
                  <button
                    className="secondary"
                    disabled={!!busy}
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button
                    className="primary"
                    disabled={
                      !!busy ||
                      !!assemblyPlan.missing.length ||
                      assemblyPlan.candidates.some(
                        (f: CadFile) =>
                          assemblyIds.includes(f.id) && f.lockUser && !owned(f),
                      )
                    }
                    onClick={() =>
                      run("Checking out assembly", async () => {
                        const r = await call(
                          "assemblyCheckout",
                          assemblyPlan.projectId,
                          {
                            assemblyId: assemblyPlan.root.id,
                            ids: assemblyIds,
                          },
                        );
                        setModal(null);
                        await refresh();
                        notify(
                          r.acquired +
                            " files checked out; " +
                            r.count +
                            " selected files reserved to you.",
                        );
                      })
                    }
                  >
                    Check out {assemblyIds.length} files
                  </button>
                </div>
              </>
            )}
            {modal === "presence" && (
              <>
                <p>
                  Online means a signed-in app or browser has checked in within
                  90 seconds. Closing the app or losing connection may take up
                  to 90 seconds to appear offline.
                </p>
                <div className="users-list">
                  {presence.map((p) => (
                    <div key={p.id}>
                      <strong>{p.name}</strong>
                      <span
                        className={
                          p.online ? "presence-online" : "presence-offline"
                        }
                      >
                        {p.online ? "● Online" : "○ Offline"}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
            {modal === "recovery" && project && user?.role === "admin" && (
              <>
                <p>
                  {project.name} / {project.branch}
                </p>
                {!deletedFiles.length ? (
                  <p>No deleted files in this branch.</p>
                ) : (
                  deletedFiles.map((f) => (
                    <div className="review-decision" key={f.id}>
                      <strong>{f.path}</strong>
                      <p>
                        Deleted by {f.deletedBy} ·{" "}
                        {new Date(f.created).toLocaleString()}
                      </p>
                      <p>{f.message}</p>
                      <button
                        disabled={!!busy}
                        className="secondary"
                        onClick={() =>
                          run("Restoring file", async () => {
                            await api(
                              "/projects/" + project.id + "/recovery/" + f.id,
                              "POST",
                              { batch: f.batch },
                            );
                            setDeletedFiles(
                              await api(
                                "/projects/" + project.id + "/recovery",
                              ),
                            );
                            await refresh();
                            notify("Restored " + f.path);
                          })
                        }
                      >
                        Restore file
                      </button>
                    </div>
                  ))
                )}
              </>
            )}
            {modal === "deleteFile" && focus && user?.role === "admin" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = Object.fromEntries(new FormData(e.currentTarget));
                  run("Deleting file", async () => {
                    await api("/files/" + focus.id, "DELETE", {
                      confirmation: deleteName,
                      message: d.message,
                    });
                    setModal(null);
                    setSelected([]);
                    await refresh();
                    await loadProjects();
                    notify(
                      "File deleted from this branch. Saved history and existing local copies are retained.",
                    );
                  });
                }}
              >
                <p>
                  Remove <strong>{focus.path}</strong> from{" "}
                  <strong>{project?.branch}</strong>? Other branches are
                  unaffected.
                </p>
                <p role="note">
                  Deleting a referenced part can break assemblies. Check its
                  dependencies first. Existing local copies are not erased; use
                  a clean workspace to verify the remaining assembly. History is
                  retained, but in-app restore is not available yet.
                </p>
                <label>
                  Deletion reason
                  <textarea required name="message" maxLength={1000} />
                </label>
                <label>
                  Type the file path to confirm
                  <input
                    value={deleteName}
                    onChange={(e) => setDeleteName(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button
                    className="primary danger"
                    disabled={!!busy || deleteName !== focus.path}
                  >
                    Delete file
                  </button>
                </div>
              </form>
            )}
            {modal === "deleteProject" && project && user?.role === "admin" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  run("Deleting project", async () => {
                    await api("/projects/" + project.id, "DELETE", {
                      confirmation: deleteName,
                    });
                    activeProject.current = undefined;
                    setProject(null);
                    setFiles([]);
                    setSelected([]);
                    setFolders([]);
                    setFolder("");
                    setView("files");
                    setModal(null);
                    await loadProjects();
                    notify("Project and its test branches deleted.");
                  });
                }}
              >
                <p>
                  This removes <strong>{project.name}</strong>, all its test
                  branches, files and history from the app. Release any active
                  checkouts first.
                </p>
                <p>
                  This cannot be undone in the app. Downloaded CAD files,
                  backups and retained Git/LFS storage are not erased.
                </p>
                <label>
                  Type the project name to confirm
                  <input
                    autoFocus
                    value={deleteName}
                    onChange={(e) => setDeleteName(e.target.value)}
                    autoComplete="off"
                  />
                </label>
                <div className="modal-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={!!busy}
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button
                    className="primary danger"
                    disabled={!!busy || deleteName !== project.name}
                  >
                    Delete project
                  </button>
                </div>
              </form>
            )}
            {modal === "branch" && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const name = new FormData(e.currentTarget).get("name");
                  run("Creating test branch", async () => {
                    const b = await api(
                      "/projects/" + project!.root_id + "/branches",
                      "POST",
                      { name },
                    );
                    await loadProjects();
                    switchProject(b);
                    setModal(null);
                    notify("Shared test branch created from main.");
                  });
                }}
              >
                <p>
                  Copies the entire saved main branch. Test changes stay
                  separate. There is no merge into main.
                </p>
                <label>
                  Branch name
                  <input
                    name="name"
                    required
                    maxLength={40}
                    pattern="[a-zA-Z0-9][a-zA-Z0-9_-]*"
                    placeholder="wing-test"
                    autoFocus
                  />
                </label>
                <button className="primary full" disabled={!!busy}>
                  Create test branch
                </button>
              </form>
            )}
            {["project", "folder", "checkin", "users"].includes(modal) && (
              <form onSubmit={submitModal}>
                {modal === "project" && (
                  <>
                    <p>
                      Keep related parts, assemblies, and drawings together.
                    </p>
                    <label>
                      Project name
                      <input
                        autoFocus
                        name="name"
                        required
                        maxLength={80}
                        placeholder="e.g. VTOL Airframe"
                      />
                    </label>
                    <label>
                      Description
                      <textarea
                        name="description"
                        maxLength={500}
                        placeholder="What is the team building?"
                      />
                    </label>
                  </>
                )}
                {modal === "folder" && (
                  <>
                    <p>New folder in {folder || project?.name}.</p>
                    <label>
                      Folder name
                      <input
                        autoFocus
                        required
                        name="name"
                        placeholder="e.g. Airframe"
                      />
                    </label>
                  </>
                )}
                {modal === "checkin" && (
                  <>
                    <p>
                      Save and close these files in SOLIDWORKS first. Your
                      check-in becomes available to everyone on{" "}
                      {project?.branch || "main"}.
                    </p>
                    <div className="modal-file-list">
                      {chosen.map((f) => (
                        <div key={f.id}>
                          <File size={15} />
                          {f.path}
                        </div>
                      ))}
                    </div>
                    <label>
                      What changed?
                      <small>Required check-in message</small>
                      <textarea
                        autoFocus
                        required
                        name="message"
                        maxLength={1000}
                        placeholder="Describe the changes for your team…"
                      />
                    </label>
                  </>
                )}
                {modal === "users" && (
                  <>
                    <p>
                      {users.length} accounts ·{" "}
                      {users.filter((u) => u.active).length} active
                    </p>
                    <div className="users-list">
                      {users.map((u) => (
                        <div key={u.id}>
                          <span className="avatar">{initials(u.name)}</span>
                          <span>
                            <strong>{u.name}</strong>
                            <small>{u.email}</small>
                          </span>
                          <span className="version">{u.role}</span>
                          <span>{u.active ? "Active" : "Disabled"}</span>
                          {u.id !== user?.id && (
                            <button
                              type="button"
                              className="secondary"
                              disabled={!!busy}
                              onClick={() =>
                                run("Updating account", async () => {
                                  await api(
                                    "/users/" + u.id + "/access",
                                    "POST",
                                    { active: !u.active },
                                  );
                                  setUsers(await api("/users"));
                                  notify(
                                    u.active
                                      ? "Account disabled and sessions revoked"
                                      : "Account enabled; sign in again",
                                  );
                                })
                              }
                            >
                              {u.active ? "Disable access" : "Enable access"}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                    <h3>Add a teammate</h3>
                    <label>
                      Full name
                      <input required name="name" />
                    </label>
                    <label>
                      Email
                      <input type="email" required name="email" />
                    </label>
                    <label>
                      Password
                      <input
                        type="password"
                        required
                        minLength={10}
                        name="password"
                        placeholder="At least 10 characters"
                      />
                    </label>
                    <label>
                      Role
                      <select name="role">
                        <option value="member">Team member</option>
                        <option value="admin">Administrator</option>
                      </select>
                    </label>
                  </>
                )}
                <div className="modal-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setModal(null)}
                  >
                    Cancel
                  </button>
                  <button className="primary" disabled={!!busy}>
                    {busy ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : (
                      <Check size={15} />
                    )}{" "}
                    {modal === "checkin"
                      ? "Check in files"
                      : modal === "users"
                        ? "Create account"
                        : "Create " + modal}
                  </button>
                </div>
              </form>
            )}
            {modal === "undo" && (
              <>
                <p>
                  This restores the checked-in version of{" "}
                  <strong>{focus?.path}</strong> and discards your working
                  changes. A recovery copy is kept locally.
                </p>
                <div className="modal-actions">
                  <button className="secondary" onClick={() => setModal(null)}>
                    Keep working
                  </button>
                  <button
                    className="danger"
                    disabled={!!busy}
                    onClick={() =>
                      run("Restoring file", async () => {
                        await call("undo", project!.id, focus);
                        await refresh();
                        setModal(null);
                        notify(
                          "Checkout cancelled. Checked-in version restored.",
                        );
                      })
                    }
                  >
                    Discard changes & release
                  </button>
                </div>
              </>
            )}
            {modal === "settings" && (
              <>
                <p>
                  Connect to the host through Tailscale. Remote connections
                  require HTTPS.
                </p>
                <label>
                  Server address
                  <input
                    value={serverInput}
                    onChange={(e) => setServerInput(e.target.value)}
                    placeholder="https://forge.your-tailnet.ts.net"
                  />
                </label>
                <button
                  className="primary"
                  disabled={!!busy}
                  onClick={() =>
                    run("Connecting", async () => {
                      await call("connect", serverInput);
                      setUser(null);
                      setProjects([]);
                      setProject(null);
                      await health();
                      setModal(null);
                      notify("Connected. Sign in to this host.");
                    })
                  }
                >
                  Connect to host <ArrowUpRight size={14} />
                </button>
                {user?.role === "admin" && (
                  <button
                    className="secondary"
                    onClick={() =>
                      run("Loading team", async () => {
                        setUsers(await api("/users"));
                        setModal("users");
                      })
                    }
                  >
                    Manage team accounts
                  </button>
                )}
                <div className="settings-info">
                  <label>Local workspace</label>
                  <code>{connection.workspace}</code>
                  <label>Application</label>
                  <span>UAV Forge PDM · 0.1.0 prototype</span>
                </div>
                {user?.role === "admin" && (
                  <button
                    className="secondary full"
                    disabled={!!busy}
                    onClick={() =>
                      run("Creating backup", async () => {
                        const r = await api("/backup", "POST");
                        notify("Backup created on host: " + r.path);
                      })
                    }
                  >
                    <ShieldCheck size={16} />
                    Create server backup
                  </button>
                )}
                <p className="fine-print">
                  Copy backups to a separate drive. The host must stay on for
                  team access.
                </p>
              </>
            )}
            {modal === "help" && (
              <>
                <ol className="help-steps">
                  <li>
                    <strong>Download files.</strong>
                    <p>
                      Download the project to your managed local folder. Close
                      project documents before updating.
                    </p>
                  </li>
                  <li>
                    <strong>Check out what you need.</strong>
                    <p>
                      Only your checked-out files become editable. Other
                      teammates can still view them.
                    </p>
                  </li>
                  <li>
                    <strong>Save, close, and check in.</strong>
                    <p>
                      Add a short description so everyone knows what changed.
                    </p>
                  </li>
                </ol>
                <p className="fine-print">
                  Import complete assembly folders. Test branches copy saved
                  main and never merge back. Switch to main and check out files
                  to apply your final changes.
                </p>
                <button className="primary full" onClick={() => setModal(null)}>
                  Close <ArrowUpRight size={15} />
                </button>
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
