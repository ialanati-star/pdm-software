# UAV Forge PDM — 0.4.3

A Windows desktop CAD vault for a student engineering team. The development interface uses a charcoal dark theme, restrained UAV Forge yellow accents and the official logo. It is a working client/server prototype, not a SOLIDWORKS add-in.

**Target:** SOLIDWORKS 2026, a separate Windows host, and 10+ students connecting through Tailscale. Real SOLIDWORKS 2026 assembly testing and a two-computer Tailscale pilot remain necessary before relying on it for team work.

See [QA-0.4.3.md](QA-0.4.3.md) for release candidate test results and remaining field checks.

## Install and start

Run `pnpm package` on Windows to build `release/UAV Forge PDM Setup 0.4.3.exe`. It includes the desktop runtime; students do not need Node.js, Git, or a GitHub account.

- **Student computer:** launch **UAV Forge PDM**, enter the HTTPS address from the host administrator, and sign in.
- **Host computer:** launch **UAV Forge Host** from the Start menu, create the first administrator, then follow [HOST-SETUP.md](HOST-SETUP.md).
- The normal client does not start a server. The Host shortcut explicitly passes `--host`.
- This pilot installer is unsigned. Windows may show an unknown-publisher/SmartScreen warning. A signed release is not included.

The host application must remain running and the host computer awake. Closing the host app stops the server. Automatic Windows service installation and automatic updates are not part of this build.

## Implemented

- Individual accounts with hashed passwords, authenticated sessions, and admin-created users.
- Multiple projects, folder creation, selected-file import, and complete-folder import.
- Project file browser, search, status filters, multiple selection, and file details.
- Exclusive checkout per file, tied to a user and local workspace.
- Windows read-only attributes for managed files; checkout makes the local file writable.
- Open CAD documents through their Windows association (configure SOLIDWORKS 2026 as the default).
- Check-in with a description, atomic database publication of a batch, and lock release on success.
- Undo checkout with an explicit discard warning and a local recovery copy.
- Get Latest with hash verification, disk staging, and protection against overwriting local edits.
- Immutable saved file versions, file history, and a project activity feed.
- Every member can contribute to the shared main version.
- Admin release of abandoned checkouts, with an activity record.
- Manual server backup and a verification-based restore utility.
- Windows installer with client and host shortcuts.

## Daily workflow

1. Create a project. Import a **self-contained assembly folder** with all referenced parts and drawings. Existing paths are rejected during import; use checkout/check-in to update them.
2. Click **Get Latest** to download to the managed workspace.
3. Select a file and **Check out file**. Other people can view it but cannot check it out or submit changes to it.
4. Open in SOLIDWORKS, edit, save, and **close affected documents**.
5. Check in with a description. Other students click Get Latest to download the changes.

Only the selected file is checked out, not every referenced component. Check out each part you intend to modify. Use multi-selection to check several owned files in as one change.

## Local files

The default workspace is `Documents/UAV Forge PDM/<server-id>/<project-id>/main`. The app's **Open local folder** button opens the correct location. Server and project identifiers prevent same-name projects from sharing files. Keep this workspace out of OneDrive or other automatic sync tools.

Hidden `.forge-*` files hold workspace metadata, recovery files, and transfer staging. Do not edit them. A checkout belongs to the specific workspace that acquired it. Signing in from another machine does not automatically inherit permission to edit that working copy.

Read-only attributes are a workflow aid on personal computers. Users can deliberately change their own local permissions, but the server still rejects a check-in without the correct checkout. This is not DRM.

## Prototype limits

- Shared **main only**. No branches, merging, moving/renaming/deleting managed files, previews, BOMs, or reference repair.
- No automatic detection of open SOLIDWORKS documents. Close affected documents before sync, checkout transitions, check-in, or undo. The app cannot guarantee a document already open in SOLIDWORKS changes its editing state immediately.
- A real 99-file plane project passed local import/sync, read-only assembly opening, and verification of 46 dependency paths in SOLIDWORKS 2026 SP4.1. A checked-out part passed a custom-property edit/save/check-in and read-only reopening from a second workspace. All original source hashes remained unchanged. See QA-0.4.3.md for scope and remaining tests. Fixtures and test accounts are not included in the installed vault.
- The latest packaged executable passed client/host startup and the full desktop workflow after the user disabled Smart App Control on this laptop. It remains unsigned and may be blocked by other computers' policies.
- A Windows CAD file association is required for Open in SOLIDWORKS.
- 512 MB per file and 5,000 files per check-in batch. Large-project throughput and 10+ concurrent real users have not been load-tested.
- Upload/download transfer retries are manual. Transfers are staged and verified; there is no chunk-resume protocol or progress percentage yet.
- History is viewable; a user-facing restore-old-version action is not included. Existing immutable objects are retained on the host.
- User creation and roles are included. Account disable/reset screens, self-service recovery, and email invitations are not included.
- Files downloaded previously can be opened through Windows Explorer while offline. The app requires the host for login and checkout/check-in operations.
- Backup is manual. Backups on the same disk are not protection against disk failure; copy them to another device.
- SQLite and file operations are synchronous in this prototype; prioritize a small pilot before broad use.

## Development

Node.js 24 and pnpm are recommended. Use the committed lockfile.

```powershell
pnpm install
pnpm test
pnpm build
pnpm desktop
```

Run the native UI workflow with `pnpm test:desktop`. After packaging, `pnpm test:package` verifies packaged client and host startup. Tests use isolated temporary profiles and synthetic files; no live team data is required.

For a development host:

```powershell
$env:FORGE_HOST = '1'
pnpm desktop
```

For a separate headless backend:

```powershell
$env:FORGE_DATA = 'D:\UAVForgeVault'
pnpm server
```

The server binds `127.0.0.1:4319`. Set `FORGE_SERVER` to connect a development client to a different address. `FORGE_PROFILE` and `FORGE_WORKSPACE` allow isolated test directories. For frontend hot reload run `pnpm dev`, then launch the desktop app with `FORGE_DEV_URL=http://127.0.0.1:5173` and a separately configured backend connection.

Package on Windows:

```powershell
pnpm package
```

The packaging wrapper uses electron-builder's built-in NSIS extractor to produce the uninstaller without launching a temporary installer during the build. It does not disable runtime security or modify the installed application's environment.

## Architecture

- React + TypeScript + Vite for the interface; Lucide icons; custom CSS.
- Electron with a sandboxed renderer, context isolation, and a narrow preload bridge.
- Native Node.js HTTP API and SQLite; no external database installation.
- One bare Git repository per project. Each check-in creates a real commit containing a complete tree of standard Git LFS pointers; file contents live in shared host-local LFS storage. History displays actual Git commit IDs.
- SQLite stores accounts, checkout locks, file/version indexes and a transactional commit publication journal. Startup reconciles Git main refs against that journal after interrupted check-ins.
- scrypt password hashes; hashed server-side session tokens; desktop remembered sessions are encrypted using Windows-backed Electron safeStorage. Browser sessions use HttpOnly, SameSite cookies. Passwords are not saved by the client.
- Server enforces all account and checkout decisions. Students have no direct repository credentials.
- Tailscale Serve supplies private HTTPS connectivity. Only the host requires Git and Git LFS on PATH (or FORGE_GIT set to the Git executable). Students need neither. No GitHub account or external Git hosting is used.
- The PDM API transfers CAD bytes to students. The local repositories are not exposed as a general Git/LFS remote; Git branch creation and merging are not yet in the app. Never edit refs directly or run Git/LFS prune: repositories share LFS storage and SQLite journals published heads.

## Verification

Automated server/workspace tests cover authentication, exclusive locks, unauthorized and stale check-ins, atomic publication, Windows path validation, backup recovery, read-only flags, local-edit protection, corrupted downloads, and undo recovery.

An Electron end-to-end run exercises initial setup, login, project creation, native folder import, local synchronization, checkout, check-in, history, undo, and team account creation. The supplied screenshot uses clearly synthetic UI-test files and users; it is not evidence of SOLIDWORKS integration testing.

Next acceptance test: two actual student computers, the chosen host over Tailscale, and a representative SOLIDWORKS 2026 assembly copied from a disposable test project.


## UI, branches and previews

- Top project/folder switcher (Ctrl+K), branch selector, dark layout and resizable details panel.
- Virtual Parts, Subassemblies, Top-level assemblies and Drawings categories. Physical paths stay unchanged to preserve CAD references; assembly classification needs the native dependency catalog.
- Shared test branches copied from committed main, with separate checkouts and workspaces. No merge to main.
- Interactive native geometry preview with orbit, pan, zoom and expanded view. The host needs an installed, usable SOLIDWORKS instance and interop libraries; this is not a headless CAD conversion service. Preview generation uses a private read-only snapshot.
- Material colors and transparency are exported; installed texture images supply average tones, not full texture maps, decals or identical SOLIDWORKS rendering. The real-plane preview and rotation passed; many surfaces remain white and appearance fidelity is deferred.

Preview snapshots and generated meshes live under the vault preview cache. They can consume significant disk space; automatic cache retention is not implemented. They are derived data and are not included in backup. Native conversion is serialized, with a three-minute timeout and 128 MB JSON output limit. Ten-student concurrent performance remains untested.

## Projects, folders and accounts

- Click the project name at the top (or Ctrl+K), then **New project**.
- Open a project and click **New folder** beside the file count. New folders are created inside the currently selected folder.
- Workspace administrators click **Team accounts** at the top right to see every account, email, role and Active/Disabled status, and add teammates. Members cannot access this list.
- Select **Stay signed in for 30 days** when signing in. The host must be reachable to restore the session. Sign out revokes the session and clears the saved credential. Leaving the option unchecked avoids persistent desktop login; browsers receive only a session cookie.

## Folder import

Use **Import folder** in the website or desktop app. Select the source folder itself. Its contents are imported into the currently selected project folder; nested folder names and filenames stay unchanged. To retain an outer folder named Plane CAD, create/open Plane CAD in the project first, then import into it. Existing files are rejected rather than overwritten. Browser uploads support 5,000 files per batch and 512 MB per file. Desktop and browsers with the directory-picker API preserve empty subfolders; the browser file-input fallback cannot report empty directories. Local CAD editing and Get Latest still require the Windows app.


## Delete a project (admin only)

Select the project and switch to main. Open the top project menu and choose **Delete current project…**. Type the exact project name, then confirm. This deletes the project's application records, files/history indexes and every test branch in one transaction. Active checkouts in any branch must be released first. Members cannot use this action, including through the API. There is no in-app undo; use a pre-deletion backup for recovery. Existing local CAD copies and retained Git/LFS/preview bytes are not erased or reclaimed by this action.


For today's member pilot and stress-test procedure, see [PILOT-TEST.md](PILOT-TEST.md). Latest isolated load results are in STRESS-RESULTS.json. Real multi-computer acceptance is still required.


## Daily UI and combined history

Use Add… for folder import, file upload or new folders; the menu shows the destination. Folder rows and breadcrumbs navigate the preserved structure. Preview, Details and History are separate inspector tabs. Browser mode explicitly explains which operations require the Windows app. Project deletion is in the adjacent ••• Project actions menu (admin, main only). Team accounts remains directly accessible and is also linked from Settings.

History now shows all project branches together with real Git parent links, unique shared commits, branch tips and fork labels. Click branch badges to open a branch, and expand changed files on a commit. It refreshes every 15 seconds while open. No merge operation is provided. Very long histories and large numbers of branches are not yet paginated or virtualized.

Interrupted check-ins now save a local pending request and retry with the same request ID. If confirmation remains pending, reconnect and use Get Latest to reconcile; newer local edits are preserved. Browser import retains a pending publication until you retry Import folder. Offline sign-out clears local desktop credentials; the UI reports when the unreachable host could not revoke the remote session. Browser sign-out suppresses resumption and revokes the old cookie session on reconnect. Successful group logins do not consume the failed-login limit.

## File deletion and team presence

Admins can select a file and choose Delete file, enter a reason, and type its exact path. Deletion creates a Git commit on the selected branch and retains saved history; other branches are unaffected. Active checkouts block deletion. Referencing assemblies may break. Existing downloaded copies are not erased, and an administrator can restore the file from the branch’s Recovery bin. Use a clean workspace to verify the resulting assembly.

The online-count button opens Team presence for signed-in members. Each app sends a heartbeat every 30 seconds; Online means at least one authenticated session checked in within 90 seconds. Logout clears that session; another open session keeps the user online. Host restart resets presence. This is approximate connection status, not CAD editing activity.

