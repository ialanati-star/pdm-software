import React, { useState } from "react";
import {
  Box,
  Layers,
  ChevronRight,
  ChevronDown,
  ExternalLink,
} from "lucide-react";
type File = { id: string; path: string; lockName?: string | null };
export function AssemblyTree({
  root,
  files,
  catalog,
  onInspect,
}: {
  root: File;
  files: File[];
  catalog: any;
  onInspect: (file: File) => void;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const refs = catalog?.status === "ready" ? catalog.references || {} : {};
  const lookup = new Map(files.map((f) => [f.path.toLowerCase(), f]));
  const referenceKeys = new Map(
    Object.keys(refs).map((k) => [k.toLowerCase(), k]),
  );
  let count = 0;
  function node(
    name: string,
    key: string,
    ancestors: Set<string>,
    depth: number,
  ): React.ReactNode {
    if (++count > 1500) return null;
    const lower = name.toLowerCase(),
      f = lookup.get(lower),
      assembly = /[.]sldasm$/i.test(name),
      cycle = ancestors.has(lower),
      referenceKey = referenceKeys.get(lower),
      known = referenceKey !== undefined;
    const children =
      known && Array.isArray(refs[referenceKey!])
        ? [
            ...new Set<string>(
              refs[referenceKey!].filter((x: any) => typeof x === "string"),
            ),
          ]
        : [];
    const open = !collapsed.has(key),
      next = new Set(ancestors);
    next.add(lower);
    return (
      <li key={key} className={assembly ? "tree-assembly" : "tree-part"}>
        <div className="assembly-node">
          {assembly && !cycle && depth < 30 ? (
            <button
              className="tree-toggle"
              aria-label={(open ? "Collapse " : "Expand ") + name}
              aria-expanded={open}
              onClick={() =>
                setCollapsed((old) => {
                  const value = new Set(old);
                  value.has(key) ? value.delete(key) : value.add(key);
                  return value;
                })
              }
            >
              {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            </button>
          ) : (
            <span className="tree-dot" />
          )}
          {assembly ? <Layers size={17} /> : <Box size={16} />}
          <button
            className="tree-file"
            disabled={!f}
            title={name}
            onClick={() => f && onInspect(f)}
          >
            <strong>{name.split("/").pop()}</strong>
            <small>
              {!f
                ? "Missing from this branch"
                : cycle
                  ? "Circular reference"
                  : assembly
                    ? depth === 0
                      ? "Master assembly"
                      : "Subassembly"
                    : "Part"}
              {f?.lockName ? " · " + f.lockName : ""}
            </small>
          </button>
          {f && <ExternalLink size={12} className="tree-inspect-icon" />}
        </div>
        {assembly && open && !cycle && (
          <ul>
            {depth >= 30 ? (
              <li className="tree-message">
                Depth limit reached. Inspect this subassembly separately.
              </li>
            ) : !known ? (
              <li className="tree-message">Dependency data unavailable</li>
            ) : !children.length ? (
              <li className="tree-message">No references recorded</li>
            ) : (
              children.map((child, i) =>
                node(child, key + "/" + i, next, depth + 1),
              )
            )}
          </ul>
        )}
      </li>
    );
  }
  return (
    <section className="assembly-tree" aria-label="Assembly structure">
      <div className="assembly-tree-heading">
        <Layers size={16} />
        <strong>Assembly structure</strong>
        <button onClick={() => setCollapsed(new Set())}>Expand all</button>
      </div>
      <p className="tree-caption">
        Connections use cached file references, not component instances.
        Repeated instances, suppressed or external components may be omitted.
      </p>
      {catalog?.status !== "ready" && (
        <p className="tree-warning">
          {catalog?.status === "queued" || catalog?.status === "generating"
            ? "Dependency information is loading."
            : "No dependency map is available for this revision. Native scanning remains disabled on this host."}
        </p>
      )}
      <div className="assembly-tree-scroll">
        <ul className="tree-root">{node(root.path, "root", new Set(), 0)}</ul>
      </div>
      {count > 1500 && (
        <p className="tree-warning">
          Showing up to 1,500 nodes. Inspect a subassembly to see its structure.
        </p>
      )}
      <p className="tree-caption">
        Click a file to inspect it. Use Structure to return to this assembly.
      </p>
    </section>
  );
}
