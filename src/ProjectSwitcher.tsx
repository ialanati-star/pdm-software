import {
  FolderOpen,
  GitBranch,
  ChevronDown,
  Plus,
  MoreHorizontal,
} from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
export function ProjectSwitcher({
  projects,
  project,
  onSelect,
  api,
  onBranch,
  onCreate,
  onDelete,
  onRecovery,
}: {
  projects: any[];
  project: any;
  onSelect: (p: any, folder?: string) => void;
  api: any;
  onBranch: () => void;
  onCreate?: () => void;
  onRecovery?: () => void;
  onDelete?: () => void;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(""),
    [folders, setFolders] = useState<Record<string, string[]>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [folderError, setFolderError] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((v) => !v);
      }
      if (e.key === "Escape") setOpen(false);
    };
    const click = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", click);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mousedown", click);
    };
  }, []);
  const main = projects.filter((p) => (p.branch || "main") === "main"),
    branches = projects.filter(
      (p) => p.root_id === project?.root_id || p.id === project?.root_id,
    );
  async function load(p: any) {
    setFolderError("");
    if (expanded === p.id) {
      setExpanded(null);
      return;
    }
    setExpanded(p.id);
    const s = await api("/projects/" + p.id + "/snapshot");
    const names = [
      ...new Set<string>([
        ...s.folders,
        ...s.files.flatMap((f: any) => {
          const a = f.path.split("/");
          return a
            .slice(0, -1)
            .map((_: any, i: number) => a.slice(0, i + 1).join("/"));
        }),
      ]),
    ].sort();
    setFolders((old) => ({ ...old, [p.id]: names }));
  }
  return (
    <div className="workspace-switcher" ref={root}>
      <button
        className="project-switch-button"
        aria-label="Switch project"
        aria-expanded={open}
        onClick={() => {
          root.current?.querySelector("details")?.removeAttribute("open");
          setOpen(!open);
        }}
      >
        <FolderOpen size={16} className="switcher-icon" aria-hidden="true" />
        <span className="project-trigger-name">
          {project?.name || "Select project"}
        </span>
        <span className="switcher-shortcut">Ctrl K</span>
        <ChevronDown
          size={15}
          className="switcher-chevron"
          aria-hidden="true"
        />
      </button>
      {project && (
        <>
          <span className="switcher-slash" aria-hidden="true" />
          <div className="branch-selector">
            <GitBranch size={15} aria-hidden="true" />
            <select
              aria-label="Branch"
              value={project.id}
              onChange={(e) =>
                onSelect(projects.find((p) => p.id === e.target.value))
              }
            >
              {branches.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.branch || "main"}
                </option>
              ))}
            </select>
            <ChevronDown
              size={14}
              className="branch-chevron"
              aria-hidden="true"
            />
          </div>
          <button
            className="test-branch-button"
            title="Create shared test branch from main"
            onClick={onBranch}
          >
            <Plus size={15} aria-hidden="true" /> Test branch
          </button>
        </>
      )}
      {(onDelete || onRecovery) && project && (
        <details className="project-actions">
          <summary onClick={() => setOpen(false)} aria-label="Project actions">
            <MoreHorizontal size={18} aria-hidden="true" />
          </summary>
          <div className="project-menu-footer">
            <small>{project.name}</small>
            {onRecovery && (
              <button
                onClick={() => {
                  root.current
                    ?.querySelector("details")
                    ?.removeAttribute("open");
                  onRecovery();
                }}
              >
                Recovery bin
              </button>
            )}
            {onDelete && (
              <button className="danger" onClick={onDelete}>
                Delete current project…
              </button>
            )}
          </div>
        </details>
      )}
      {open && (
        <div className="project-popover">
          <input
            autoFocus
            aria-label="Find project"
            placeholder="Find a project…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {onCreate && (
            <button
              className="new-project-action"
              onClick={() => {
                setOpen(false);
                onCreate();
              }}
            >
              ＋ New project
            </button>
          )}
          <div className="menu-section-label">Projects</div>
          {!main.some((p) =>
            p.name.toLowerCase().includes(query.toLowerCase()),
          ) && <p className="menu-empty">No matching projects</p>}
          {folderError && (
            <p role="alert" className="menu-empty">
              {folderError}
            </p>
          )}
          <div className="project-options">
            {main
              .filter((p) => p.name.toLowerCase().includes(query.toLowerCase()))
              .map((p) => (
                <div key={p.id}>
                  <div
                    className={
                      "project-option" +
                      (p.id === project?.root_id ? " active-project" : "")
                    }
                  >
                    <button
                      onClick={() => {
                        onSelect(p, "");
                        setOpen(false);
                      }}
                    >
                      {p.name}
                      <small>{p.fileCount} files</small>
                    </button>
                    <button
                      aria-label={"Show folders in " + p.name}
                      onClick={() =>
                        load(p).catch(() =>
                          setFolderError(
                            "Could not load folders. Click Folders to retry.",
                          ),
                        )
                      }
                    >
                      Folders ⌄
                    </button>
                  </div>
                  {expanded === p.id &&
                    folders[p.id]?.map((f) => (
                      <button
                        className="switch-folder"
                        key={f}
                        onClick={() => {
                          onSelect(p, f);
                          setOpen(false);
                        }}
                      >
                        {f}
                      </button>
                    ))}
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
