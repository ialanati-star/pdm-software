import React, { useEffect, useState } from "react";
export function ReviewsPanel({
  api,
  call,
  user,
  project,
  onClose,
  onRead,
}: {
  api: any;
  call: any;
  user: any;
  project: any;
  onClose: () => void;
  onRead: () => void;
}) {
  const [list, setList] = useState<any[]>([]),
    [detail, setDetail] = useState<any>(null),
    [reviewers, setReviewers] = useState<any[]>([]),
    [selected, setSelected] = useState<string[]>([]),
    [creating, setCreating] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [notice, setNotice] = useState("");
  const load = async () => setList(await api("/reviews"));
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    run(load);
  }, []);
  const open = async (id: string) => {
    setDetail(await api("/reviews/" + id));
    await api("/reviews/" + id + "/seen", "POST");
    setCreating(false);
    setMessage("");
    await load();
    onRead();
  };
  const status = (s: string) =>
    s === "changes_requested"
      ? "Changes requested"
      : s === "approved"
        ? "Approved"
        : "Pending";
  return (
    <div className="modal-backdrop">
      <section
        className="modal review-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="CAD reviews"
      >
        <header className="review-heading">
          <h2>CAD reviews</h2>
          <button disabled={busy} onClick={onClose} aria-label="Close reviews">
            ×
          </button>
        </header>
        {error && (
          <p role="alert" className="tree-warning">
            {error}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
        <div className="review-layout">
          <aside>
            <button
              className="primary full"
              disabled={busy || !project || project.branch === "main"}
              title="Submit the checked-in revision of a test branch"
              onClick={() =>
                run(async () => {
                  setReviewers(await api("/reviewers"));
                  setSelected([]);
                  setCreating(true);
                  setDetail(null);
                })
              }
            >
              Request review
            </button>
            <p className="tree-caption">
              Submit from a test branch. Approval never merges into main.
            </p>
            {list.length === 0 && <p>No reviews assigned or submitted yet.</p>}
            {list.map((r) => (
              <button
                className={
                  "review-list-item " + (detail?.id === r.id ? "active" : "")
                }
                key={r.id}
                disabled={busy}
                onClick={() => run(() => open(r.id))}
              >
                <strong>
                  {r.unread ? "● " : ""}
                  {r.title}
                </strong>
                <small>
                  {r.project_name} / {r.branch}
                </small>
                <small>
                  {status(r.status)} ·{" "}
                  {r.author === user.id
                    ? "Submitted by you"
                    : "Assigned to you"}
                </small>
              </button>
            ))}
            <button
              disabled={busy}
              className="secondary"
              onClick={() => run(load)}
            >
              Refresh reviews
            </button>
          </aside>
          <div className="review-content">
            {creating ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = new FormData(e.currentTarget);
                  run(async () => {
                    const r = await api("/reviews", "POST", {
                      projectId: project.id,
                      expectedRevision: project.revision,
                      title: d.get("title"),
                      description: d.get("description"),
                      reviewerIds: selected,
                    });
                    await open(r.id);
                    setNotice(
                      "Review submitted. Assigned reviewers will see an unread notification.",
                    );
                  });
                }}
              >
                <h3>Review {project?.branch}</h3>
                <p>
                  All checked-in files in this branch are captured at revision{" "}
                  {project?.revision}. Later check-ins do not change the review.
                </p>
                <label>
                  Title
                  <input name="title" required maxLength={150} />
                </label>
                <label>
                  What should be reviewed?
                  <textarea name="description" required maxLength={4000} />
                </label>
                <fieldset>
                  <legend>Reviewers</legend>
                  {reviewers.map((r) => (
                    <label className="review-person" key={r.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(r.id)}
                        onChange={(e) =>
                          setSelected((s) =>
                            e.target.checked
                              ? [...s, r.id]
                              : s.filter((id) => id !== r.id),
                          )
                        }
                      />
                      {r.name}
                    </label>
                  ))}
                </fieldset>
                <button
                  className="primary"
                  disabled={busy || !selected.length || selected.length > 10}
                >
                  Submit review
                </button>
              </form>
            ) : detail ? (
              <>
                <h3>{detail.title}</h3>
                <p className="review-status">
                  {status(detail.status)} · {detail.project_name} /{" "}
                  {detail.branch} · revision {detail.revision}
                </p>
                <p>
                  Submitted by {detail.authorName} ·{" "}
                  {new Date(detail.created).toLocaleString()}
                </p>
                <p className="review-description">{detail.description}</p>
                <small>
                  Commit {detail.commit_id.slice(0, 12)} · {detail.files.length}{" "}
                  files
                </small>
                <p className="tree-caption">
                  Approval applies only to this submitted revision. After making
                  changes, submit a new review request.
                </p>
                {window.forge ? (
                  <button
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      run(async () => {
                        const r = await call("reviewDownload", detail.id);
                        setNotice(r.message);
                      })
                    }
                  >
                    Download submitted CAD
                  </button>
                ) : (
                  <p>
                    Use the Windows app to download this exact revision for
                    SOLIDWORKS review.
                  </p>
                )}
                <details>
                  <summary>Submitted files</summary>
                  <ul>
                    {detail.files.map((f: any) => (
                      <li key={f.id}>
                        {f.path} · v{f.version}
                      </li>
                    ))}
                  </ul>
                </details>
                <h4>Reviewers</h4>
                {detail.reviewers.map((r: any) => (
                  <div className="review-decision" key={r.user_id}>
                    <strong>
                      {r.name} · {status(r.decision)}
                    </strong>
                    {r.feedback && <p>{r.feedback}</p>}
                  </div>
                ))}
                <h4>Discussion</h4>
                {detail.events.length === 0 && <p>No feedback yet.</p>}
                {detail.events.map((e: any) => (
                  <div className="review-event" key={e.id}>
                    <strong>{e.name}</strong>
                    <small>{new Date(e.created).toLocaleString()}</small>
                    <p>{e.message}</p>
                  </div>
                ))}
                <label>
                  Feedback
                  <textarea
                    aria-label="Review feedback"
                    value={message}
                    maxLength={4000}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                <div className="review-actions">
                  {detail.reviewers.some(
                    (r: any) =>
                      r.user_id === user.id && r.decision === "pending",
                  ) && (
                    <>
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={() =>
                          run(async () => {
                            await api(
                              "/reviews/" + detail.id + "/respond",
                              "POST",
                              { decision: "approved", message },
                            );
                            await open(detail.id);
                            setNotice("Approval sent to the author.");
                          })
                        }
                      >
                        Approve revision
                      </button>
                      <button
                        className="secondary"
                        disabled={busy || !message.trim()}
                        onClick={() =>
                          run(async () => {
                            await api(
                              "/reviews/" + detail.id + "/respond",
                              "POST",
                              { decision: "changes_requested", message },
                            );
                            await open(detail.id);
                            setNotice("Feedback sent to the author.");
                          })
                        }
                      >
                        Request changes
                      </button>
                    </>
                  )}
                  <button
                    className="secondary"
                    disabled={busy || !message.trim()}
                    onClick={() =>
                      run(async () => {
                        await api(
                          "/reviews/" + detail.id + "/respond",
                          "POST",
                          { decision: "comment", message },
                        );
                        await open(detail.id);
                      })
                    }
                  >
                    Add comment
                  </button>
                </div>
              </>
            ) : (
              <p>Select a review to see the submitted revision and feedback.</p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
