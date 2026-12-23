# UAV Forge PDM 0.4.3 QA card

Windows x64 · November 18, 2026 · Single-host automated QA passed. Member-device acceptance is open.

## Get Latest

| Scenario | Expected result | Observation |
|---|---|---|
| Open an empty project, then add an empty folder | No files → Get folders → Up to date | Passed in the packaged client |
| Import eight files and sync | Get Latest (8) → disabled Up to date | Passed |
| Check out and edit a local file, then refresh | Local changes | Passed. Check-in saved the change and restored read-only state |
| Switch to a new shared test branch | Its own download count | Passed. Eight files pending even after main had synced |
| Check in a new revision of one existing branch file from another workspace | Get Latest (1) → Up to date | Passed |
| Reopen a synced workspace using the newer client | Saved account resumes and Up to date appears | Passed across 0.4.2 and 0.4.3 binaries |
| Lose the response to a completed check-in | Recovery replays once and retains edits made after upload | Backend restart and replay tests passed. The button exposes Recover check-in when the journal exists. Its label was checked in code |

## Feature results

| Area | Procedure and pass evidence |
|---|---|
| Build and first run | TypeScript and Vite passed. Built the Windows installer. Packaged client prompted for a host. Packaged host bootstrapped a disposable admin and vault on a separate loopback port |
| Accounts and connectivity | Tested account creation, saved sessions, logout while offline, revocation after reconnect, presence expiry, admin permissions and failed server changes retaining the previous session |
| Projects, imports and workspace | Verified project creation and admin deletion, browser and native folder import, empty folders, readable workspace migration, local path collision handling, and retry on locked index files. Browser import preserved all 101 CAD fixture file paths and hashes |
| CAD editing | Tested checkout, ownership conflicts, read-only state, mandatory messages, undo with recovery copy, interrupted check-ins, protected local edits and atomic publication |
| Branches and history | Tested independent locks, contents and history, shared ancestry, combined graph, branch navigation and graph recovery after disconnect |
| Assemblies and viewer | Tested group checkout conflicts and local edits. Tree UI covered nesting, shared nodes, missing references and cycles. The real plane assembly rendered in the desktop viewer and responded to rotation |
| Review workflow | Tested assigned reviewer feedback, approval rules, notifications and immutable submitted revisions. Downloaded a 101-file review after a subsequent branch edit and verified every file’s original hash and read-only state. SOLIDWORKS rendered the downloaded master assembly with 541,450 triangles |
| Recovery and backup | Tested branch-scoped deletion, restore, history and access restrictions. Restored a separate prior vault backup and verified all 101 active file hashes |
| Updates | Tested manifest integrity, corrupt data and redirect rejection. Packaged 0.4.2 downloaded the actual 0.4.3 installer from a disposable host. Started the new binary with the same QA profile and verified login and synced CAD survived |
| Load and integrity | 25 local clients, 10 rounds, 801 timed JSON requests. All 25 one-MiB downloads verified, exactly one checkout winner, no remaining locks, Git integrity check passed. Median 27.7 ms, p95 39 ms, maximum 6.81 s |
| Access and dependencies | Defensive regression tests passed for permissions, revocation, origin checks, path restrictions, protected bootstrap, upload limits and restricted native previews. Package registry audits reported zero advisories for both production and full dependency sets |

The automated Node suite passed 40 of 40 tests. Additional desktop, browser, packaged, native CAD and load checks are listed above. Raw local evidence is in the workspace's `work/qa-043-*` logs. The installer SHA-256 is `8b50300c920a5e5ddd4ccbc2ae3df98649884a442ba75041d848a01da4abaaaa`.

## Remaining field checks

- Install over an existing member installation on a second Windows PC. Verify Tailscale access, the Windows installer flow, saved login, the local workspace and third-party file associations.
- On two physical PCs, open a disposable assembly, edit a checked-out part, check it in and confirm the second PC sees exactly one pending download and the new geometry.
- Disconnect a real member mid-transfer, reconnect, and verify local edits, lock ownership, and retry behavior. Exercise member-sized assemblies during sustained use and a laptop sleep/wake cycle.
- Restore to the intended replacement host and connect a pilot client through its real Tailscale address.

The new installer is a release candidate. Tests used isolated vaults and profiles. The team update feed was not changed by these tests.
