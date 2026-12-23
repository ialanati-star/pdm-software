# First member pilot — November 16, 2026

Use disposable CAD copies in a project named Pilot Test. The host must remain awake, Tailscale connected and UAV Forge Host running. Make a backup before the session. Do not delete the pilot project until all results are recorded.

## Before members arrive (host administrator)

1. Confirm https://forge.your-tailnet.ts.net opens on Tailscale. The browser supports import and browsing; local Get Latest, checkout/edit and opening SOLIDWORKS require the Windows app.
2. Give each tester the latest release/UAV Forge PDM Setup 0.1.0.exe, the host address and a separate member account. Use Team accounts to create users; do not share the admin account.
3. Verify every tester is on the tailnet and can reach the host. Install/start the app and enter the HTTPS address.
4. Import a self-contained CAD folder into Pilot Test. Keep the original folder separate. Test branches cannot merge into main.
5. Record tester, computer, app build timestamp, network and SOLIDWORKS version.

## First two members — 30 to 45 minutes

- Both sign in; one enables Stay signed in and restarts the app. Verify automatic login and sign-out clearing.
- Both navigate project/folders and Get Latest. Verify original paths and that the assembly resolves all references on each computer.
- Open an unchecked-out part: verify read-only in SOLIDWORKS.
- Both attempt checkout of the same part: exactly one succeeds; the other sees who holds it.
- The owner edits a disposable part, saves and closes it, then checks in with a message. The other member gets latest and verifies the saved change and author/history.
- Create a shared test branch; change a file there. Verify main remains unchanged and branch workspaces are separate.
- Test folder import in the website and app. Existing file collisions must report an error without overwriting.
- Disconnect one tester from Tailscale. Verify useful failure feedback and that existing local edits survive. Reconnect and retry deliberately; do not assume an interrupted check-in failed before checking history.
- Member accounts must not see Team accounts or project deletion. Admin deletion must require exact-name confirmation and reject active checkouts. Use only a disposable extra project for deletion.
- Try one preview, then reopen it to exercise the cache. Appearance fidelity is deferred.

## Expand to 10+ members

Have everyone browse and sync simultaneously, then edit distinct disposable parts. Record slow requests, errors and host CPU/RAM/disk. Repeat a same-file checkout race. Do not start all native previews at once initially: conversion is serialized and can take minutes.

## Pass criteria and stop conditions

Pass: one lock owner per file, matching paths/content after sync, no lost local edits, correct history/account attribution, main unaffected by branches, and usable response times on actual laptops. Record observed timings rather than using local synthetic results as network guarantees.

Stop and retain logs if any data mismatch, lost edit, wrong-user access, duplicate checkout owner or unexplained host exit occurs. Keep originals and the pre-test backup. Do not test power-loss or disk-full on the live host; those need an isolated host clone.

## Repeatable local stress harness

Run `node tests/stress.mjs` from the source project (Node 24 and host Git/LFS required). Optional environment variables FORGE_STRESS_CLIENTS (2–50) and FORGE_STRESS_ROUNDS (1–100). It always creates an isolated temporary vault and writes STRESS-RESULTS.json. It does not target the live host. Covers concurrency, checkout exclusivity, independent writes, downloaded hashes and Git integrity. Excludes native CAD conversion, WAN/Tailscale behavior, interrupted transfers, disk exhaustion and power loss.

## Record results

| Tester/computer | Scenario | Expected | Observed/time | Pass/fail | Screenshot/error |
|---|---|---|---|---|---|
| | | | | | |

After the first session, prioritize fixes based on failures. Next product additions: admin password reset/account disabling, automatic off-device backups, and a clearer combined branch history. Full production readiness is not established by this pilot.

Updated UI: imports are under Add…; deletion is under ••• Project actions on main. Preview is a dedicated inspector tab. Include a History test: advance main and one test branch, verify distinct lanes, shared initial history once, correct fork marker, changed-file expansion and branch navigation.
