import { randomUUID } from "node:crypto";
export class Reviews {
  constructor(vault) {
    this.v = vault;
    vault.db.exec(
      `CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,author TEXT NOT NULL,project_id TEXT NOT NULL,project_name TEXT NOT NULL,branch TEXT NOT NULL,revision INTEGER NOT NULL,commit_id TEXT NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,snapshot TEXT NOT NULL,created TEXT NOT NULL);CREATE TABLE IF NOT EXISTS review_members(review_id TEXT,user_id TEXT,decision TEXT DEFAULT 'pending',feedback TEXT DEFAULT '',decided TEXT,seen TEXT,PRIMARY KEY(review_id,user_id));CREATE TABLE IF NOT EXISTS review_events(id TEXT PRIMARY KEY,review_id TEXT,user_id TEXT,message TEXT,created TEXT);`,
    );
  }
  detail(user, id) {
    const r = this.v.one(
      "SELECT r.*,u.name authorName FROM reviews r JOIN users u ON u.id=r.author WHERE r.id=?",
      id,
    );
    if (!r) throw Error("Review not found");
    if (
      r.author !== user.id &&
      !this.v.one(
        "SELECT 1 FROM review_members WHERE review_id=? AND user_id=?",
        id,
        user.id,
      )
    )
      throw Error("This review is not assigned to you");
    const members = this.v.all(
      "SELECT m.*,u.name FROM review_members m JOIN users u ON u.id=m.user_id WHERE review_id=?",
      id,
    );
    const reviewers = members.filter((m) => m.user_id !== r.author);
    const events = this.v.all(
      "SELECT e.*,u.name FROM review_events e JOIN users u ON u.id=e.user_id WHERE review_id=? ORDER BY e.rowid",
      id,
    );
    const updated = events.at(-1)?.created || r.created;
    return {
      ...r,
      files: JSON.parse(r.snapshot),
      snapshot: undefined,
      reviewers,
      events,
      status: reviewers.some((m) => m.decision === "changes_requested")
        ? "changes_requested"
        : reviewers.every((m) => m.decision === "approved")
          ? "approved"
          : "pending",
      unread:
        (members.find((m) => m.user_id === user.id)?.seen || "") < updated,
    };
  }
  list(user) {
    return this.v
      .all(
        "SELECT review_id FROM review_members WHERE user_id=? ORDER BY rowid DESC LIMIT 200",
        user.id,
      )
      .map((r) => {
        const d = this.detail(user, r.review_id);
        return { ...d, files: undefined, events: undefined };
      });
  }
  create(
    user,
    { projectId, reviewerIds, title, description, expectedRevision },
  ) {
    if (
      typeof title !== "string" ||
      !title.trim() ||
      title.length > 150 ||
      typeof description !== "string" ||
      !description.trim() ||
      description.length > 4000
    )
      throw Error("Enter a title and review description");
    if (
      !Array.isArray(reviewerIds) ||
      !reviewerIds.length ||
      reviewerIds.length > 10 ||
      new Set(reviewerIds).size !== reviewerIds.length ||
      reviewerIds.includes(user.id)
    )
      throw Error("Choose 1–10 other reviewers");
    return this.v.tx(() => {
      const snap = this.v.snapshot(projectId);
      if (snap.project.branch === "main")
        throw Error("Request reviews from a test branch");
      if (snap.project.revision !== expectedRevision)
        throw Error("Branch changed. Refresh before submitting the review");
      if (!snap.files.length)
        throw Error("Check in CAD before requesting review");
      if (snap.files.some((f) => f.lockUser))
        throw Error(
          "Check in or release branch checkouts before requesting review",
        );
      for (const id of reviewerIds)
        if (!this.v.one("SELECT id FROM users WHERE id=? AND active=1", id))
          throw Error("Reviewer is not active");
      const commit = this.v.projectHistory(projectId)[0]?.id;
      if (!commit) throw Error("No committed revision available");
      const id = randomUUID(),
        now = new Date().toISOString();
      this.v.run(
        "INSERT INTO reviews VALUES(?,?,?,?,?,?,?,?,?,?,?)",
        id,
        user.id,
        projectId,
        snap.project.name,
        snap.project.branch,
        snap.project.revision,
        commit,
        title.trim(),
        description.trim(),
        JSON.stringify(
          snap.files.map(({ id, path, hash, size, version }) => ({
            id,
            path,
            hash,
            size,
            version,
          })),
        ),
        now,
      );
      for (const uid of [user.id, ...reviewerIds])
        this.v.run(
          "INSERT INTO review_members(review_id,user_id,seen) VALUES(?,?,?)",
          id,
          uid,
          uid === user.id ? now : null,
        );
      return this.detail(user, id);
    });
  }
  respond(user, id, { decision, message }) {
    if (
      !["approved", "changes_requested", "comment"].includes(decision) ||
      typeof message !== "string" ||
      message.length > 4000 ||
      (decision !== "approved" && !message.trim())
    )
      throw Error("Enter feedback (required when requesting changes)");
    return this.v.tx(() => {
      const r = this.detail(user, id);
      if (decision !== "comment") {
        if (r.author === user.id)
          throw Error("Authors cannot approve their own review");
        const member = r.reviewers.find((m) => m.user_id === user.id);
        if (!member || member.decision !== "pending")
          throw Error(
            "Decision already recorded; submit a new review for a new revision",
          );
        this.v.run(
          "UPDATE review_members SET decision=?,feedback=?,decided=? WHERE review_id=? AND user_id=?",
          decision,
          message.trim(),
          new Date().toISOString(),
          id,
          user.id,
        );
      }
      const now = new Date().toISOString();
      this.v.run(
        "INSERT INTO review_events VALUES(?,?,?,?,?)",
        randomUUID(),
        id,
        user.id,
        (decision === "comment"
          ? "Comment"
          : decision === "approved"
            ? "Approved"
            : "Changes requested") +
          (message.trim() ? ": " + message.trim() : ""),
        now,
      );
      this.v.run(
        "UPDATE review_members SET seen=NULL WHERE review_id=? AND user_id<>?",
        id,
        user.id,
      );
      return this.detail(user, id);
    });
  }
  seen(user, id) {
    this.detail(user, id);
    this.v.run(
      "UPDATE review_members SET seen=? WHERE review_id=? AND user_id=?",
      new Date().toISOString(),
      id,
      user.id,
    );
    return { ok: true };
  }
}
