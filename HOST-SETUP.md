# Host setup — separate Windows computer

The host runs on the team's designated computer, not on each student's laptop.

## 1. Install and initialize locally

Install Git for Windows with Git LFS on the host first. Verify `git --version` and `git lfs version` work in a new terminal. Restart the Host app after installation so it inherits PATH. Students do not install Git or LFS.

1. Install `UAV Forge PDM Setup 0.1.0.exe` on the host.
2. Open **UAV Forge Host** from the Start menu. If using the unpacked distribution, run `UAV Forge PDM.exe --host` instead.
3. Create the initial administrator account in the app. Complete this step **before** exposing the service through Tailscale.
4. Sign in. Create a project and use **Team accounts** at the top right to create individual member accounts. Each password must have at least 10 characters. Share credentials privately.

Default data lives in the Electron user-data folder under the host's Windows profile, in a `vault` subfolder. A backup operation returns the exact backup location. To choose another data directory, set the `FORGE_DATA` environment variable before launching the host. Use a local disk, not a network share or cloud-sync folder.

Keep the Host app running. Do not also launch another backend against the same vault directory. The normal app and Host mode share a single-instance guard.

## 2. Enable private team connectivity

Install Tailscale on the host and on student computers, and add them to the team's tailnet. On the host, run:

```powershell
tailscale serve --bg http://127.0.0.1:4319
tailscale serve status
```

Follow Tailscale's HTTPS enablement prompt if needed. Share the resulting `https://...ts.net` address with the team. Use **Serve**, not public Funnel. Tailnet access rules must permit the intended students to reach the host.

Reference: https://tailscale.com/docs/features/tailscale-serve

## 3. Connect a student

1. Install Tailscale and sign in to the team's network.
2. Install and open **UAV Forge PDM** (the client shortcut).
3. Enter the HTTPS host address; sign in with the student's PDM account.
4. Choose the project and click Get Latest.
5. Associate `.SLDPRT`, `.SLDASM`, and `.SLDDRW` files with SOLIDWORKS 2026 in Windows.

Tailscale membership and a PDM account are both required. Neither students nor the host need a GitHub account.

## 4. Back up

As an administrator, open **Connection & settings → Create server backup**. The backup contains:

- `vault.sqlite`: accounts, projects, folders, checkouts, history, and activity.
- `repos/`: bare Git repositories with check-in commits and parent history.
- `lfs/`: shared Git LFS file contents (required; Git pointers alone are not a backup).
- `objects/`: retained legacy contents when upgrading an older test vault.

Copy the complete dated backup folder to another drive. A copy on the host's own disk is only a convenience snapshot. Take a backup before each pilot session until automated backups are added.

## 5. Restore

Stop the host first. Keep the current vault intact. With Node.js 24 and this source folder available, verify and restore into a **new directory**:

```powershell
node server/restore.mjs 'E:\Backups\2026-11-15-backup' 'D:\UAVForge-Restored'
```

The utility verifies SQLite integrity, referenced content hashes, Git object integrity, and commit pointers before copying. It revokes existing login sessions. It refuses to overwrite an existing destination. The new host also needs Git and Git LFS; repository LFS storage paths are reconfigured when it starts.

Set `FORGE_DATA` to the restored directory and launch Host mode again. Confirm the project files/history, then have students sign in again. Checkouts are restored; an admin can release abandoned ones after consulting the owner.

## 6. Pilot acceptance checklist

- Two distinct student accounts can connect from separate computers over Tailscale.
- An unchecked-out part opens read-only in SOLIDWORKS 2026.
- Its owner can edit after checkout; the second student cannot check it out.
- Check-in creates a new version; the second student can Get Latest.
- A deliberately modified local copy is never silently overwritten.
- An assembly and its drawing resolve to the intended downloaded project components.
- Undo restores the baseline and leaves a local recovery copy.
- Interrupted upload does not become the current shared version.
- Host restart retains projects, users, history, and checkouts.
- A backup can be restored and opened in a separate disposable test vault.

Start with copied test CAD. The automated tests cover the storage workflow but do not replace these SOLIDWORKS checks.
