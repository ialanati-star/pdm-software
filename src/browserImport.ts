type Entry = { file: File; path: string };
export async function browserImport(
  project: string,
  directory: boolean,
  destination: string,
  api: any,
  progress: (value: any) => void,
) {
  const pendingKey = "forge:pending-import:" + project;
  async function finish(payload: any, recovered: boolean) {
    try {
      await api("/projects/" + project + "/checkin", "POST", payload);
    } catch (e: any) {
      if (
        e.status >= 400 &&
        e.status < 500 &&
        ![401, 403, 408, 429].includes(e.status)
      ) {
        localStorage.removeItem(pendingKey);
        throw e;
      }
      throw Error(
        "Import confirmation pending. Reconnect and choose Import folder again to safely recover the previous upload.",
      );
    }
    localStorage.removeItem(pendingKey);
    return { count: payload.files.length, recovered };
  }
  const pending = localStorage.getItem(pendingKey);
  if (pending) return finish(JSON.parse(pending), true);
  const entries: Entry[] = [],
    folders: string[] = [];
  const prefix = destination ? destination + "/" : "";
  try {
    if (directory && (window as any).showDirectoryPicker) {
      const root = await (window as any).showDirectoryPicker({ mode: "read" });
      async function walk(handle: any, relative = "") {
        for await (const item of handle.values()) {
          const name = relative + item.name;
          if (item.kind === "directory") {
            folders.push(prefix + name);
            await walk(item, name + "/");
          } else
            entries.push({ file: await item.getFile(), path: prefix + name });
        }
      }
      await walk(root);
    } else {
      const picked = await new Promise<File[]>((resolve) => {
        const input = document.createElement("input");
        input.type = "file";
        input.multiple = true;
        if (directory) input.setAttribute("webkitdirectory", "");
        input.onchange = () => resolve(Array.from(input.files || []));
        input.addEventListener("cancel", () => resolve([]), { once: true });
        input.click();
      });
      if (!picked.length) return { cancelled: true };
      for (const file of picked) {
        const relative = directory
          ? file.webkitRelativePath.split("/").slice(1).join("/")
          : file.name;
        entries.push({ file, path: prefix + relative });
      }
    }
  } catch (e: any) {
    if (e.name === "AbortError") return { cancelled: true };
    throw e;
  }
  if (!entries.length) throw Error("This folder has no files to import.");
  if (entries.length > 5000) throw Error("Import up to 5,000 files at a time.");
  const snapshot = await api("/projects/" + project + "/snapshot");
  const existing = new Set(
    snapshot.files.map((f: any) => f.path.toLowerCase()),
  );
  const seen = new Set<string>();
  for (const entry of entries) {
    if (existing.has(entry.path.toLowerCase()))
      throw Error(
        "File already exists: " +
          entry.path +
          ". Use checkout/check-in to update it.",
      );
    if (seen.has(entry.path.toLowerCase()))
      throw Error("Duplicate file path: " + entry.path);
    seen.add(entry.path.toLowerCase());
    if (entry.file.size > 512 * 1024 * 1024)
      throw Error("File exceeds 512 MB: " + entry.path);
  }
  const changes = [];
  for (const entry of entries) {
    progress({
      label: "Uploading",
      done: changes.length,
      total: entries.length,
      path: entry.path,
    });
    const response = await fetch("/api/objects", {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Forge-Client": "browser",
      },
      body: entry.file,
    });
    const result = await response.json();
    if (!response.ok) throw Error(result.error || "Upload failed");
    changes.push({ path: entry.path, hash: result.hash });
  }
  const payload = {
    files: changes,
    folders,
    message: "Imported " + changes.length + " project files",
    device: "browser-import",
    requestId: crypto.randomUUID(),
  };
  localStorage.setItem(pendingKey, JSON.stringify(payload));
  return finish(payload, false);
}
