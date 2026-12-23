import React, { useEffect, useState } from "react";
const colors = ["#e4d45b", "#8ca9ff", "#78d7b0", "#e99ad4", "#efa975"];
export function BranchGraph({
  project,
  api,
  onOpen,
}: {
  project: any;
  api: any;
  onOpen: (id: string) => void;
}) {
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    const refresh = () =>
      api("/projects/" + project.id + "/graph")
        .then((v: any) => {
          if (active) {
            setData(v);
            setError("");
          }
        })
        .catch((e: any) => {
          if (active) setError(e.message);
        });
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [project.id, project.revision]);
  if (error) return <p role="alert">Could not load history: {error}</p>;
  if (!data) return <p>Loading branch history…</p>;
  const rows = new Map(data.commits.map((c: any, i: number) => [c.id, i]));
  const nodes = new Map<string, any>(data.commits.map((c: any) => [c.id, c]));
  const width = Math.max(70, data.branches.length * 28 + 20),
    height = data.commits.length * 112;
  return (
    <div className="branch-history">
      <div className="branch-legend">
        {data.branches.map((b: any) => (
          <button
            key={b.id}
            style={{ borderColor: colors[b.lane % colors.length] }}
            onClick={() => onOpen(b.id)}
          >
            {b.name}
            {b.id === project.id ? " · current" : ""}
          </button>
        ))}
      </div>
      <p className="history-hint">
        All branches · shared commits appear once. Click a branch to open it.
        Test branches never merge into main.
      </p>
      {!data.commits.length ? (
        <p>No check-ins yet. Import files to create the first revision.</p>
      ) : (
        <div className="graph-scroll">
          <div
            className="graph-canvas"
            style={{ paddingLeft: width, minWidth: width + 450 }}
          >
            <svg
              width={width}
              height={height}
              aria-label="Commit ancestry graph"
              role="img"
            >
              {data.commits.map((c: any, i: number) => {
                const parent = nodes.get(c.parentId);
                return parent ? (
                  <path
                    key={c.id}
                    d={
                      "M " +
                      (20 + c.lane * 28) +
                      " " +
                      (i * 112 + 28) +
                      " L " +
                      (20 + c.lane * 28) +
                      " " +
                      (Number(rows.get(parent.id)) * 112 + 12) +
                      " L " +
                      (20 + parent.lane * 28) +
                      " " +
                      (Number(rows.get(parent.id)) * 112 + 28)
                    }
                    fill="none"
                    stroke={colors[c.lane % colors.length]}
                    strokeWidth="2"
                  />
                ) : null;
              })}
              {data.commits.map((c: any, i: number) => (
                <circle
                  key={c.id}
                  cx={20 + c.lane * 28}
                  cy={i * 112 + 28}
                  r="5"
                  fill={colors[c.lane % colors.length]}
                />
              ))}
            </svg>
            {data.commits.map((c: any) => (
              <article className="commit-node graph-row" key={c.id}>
                <strong>{c.message}</strong>
                <div className="graph-badges">
                  {data.branches
                    .filter((b: any) => b.head === c.id)
                    .map((b: any) => (
                      <button key={b.id} onClick={() => onOpen(b.id)}>
                        {b.name} · latest
                      </button>
                    ))}
                  {c.initial && <span>Initial import</span>}
                  {data.branches
                    .filter((b: any) => b.base === c.id)
                    .map((b: any) => (
                      <span key={b.id}>{b.name} starts here</span>
                    ))}
                </div>
                <p className="commit-meta">
                  {c.authorName} · {new Date(c.created).toLocaleString()} ·{" "}
                  <code>{c.id.slice(0, 8)}</code>
                </p>
                <details>
                  <summary>{c.files.length} changed files</summary>
                  <ul>
                    {c.files.map((f: any) => (
                      <li key={f.path}>
                        <span>{f.path}</span>{" "}
                        <span>{f.deleted ? "Deleted" : "v" + f.version}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
