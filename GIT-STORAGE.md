# Host-local Git + LFS

Each project has a bare repository under vault/repos/<project-id>.git. Every check-in is one Git commit with the student's account name/email as author and their required message. Each commit inherits the previous tree and replaces only submitted files. .gitattributes tracks project contents with LFS. The repository holds canonical v1 pointers; the bytes use the standard vault/lfs/objects/aa/bb/<sha256> layout, shared across projects.

The host uses Git plumbing without a working tree, shell interpolation, hooks, or user Git configuration. Git configuration filenames are reserved. Git and Git LFS must be installed on the host. Students use the existing authenticated PDM API for downloads/uploads; there is no public Git remote or Git LFS Batch API endpoint. Native git-lfs can read the host's stored content using its configured lfs.storage.

SQLite retains accounts, permissions, checkout locks and searchable file indexes. Its git_commits table is the durable publication journal linking check-in batches to Git commits. Git objects are written before publication; the ref is updated inside the SQLite transaction. Failed transactions restore refs from the journal; startup repairs refs after interruption. Unreferenced immutable objects may remain after failure. Do not manually advance refs or garbage-collect repositories/LFS storage.

On upgrading an old vault, existing batches are replayed into Git in recorded insertion order, preserving messages, author identities and original timestamps. Legacy content remains on disk as a safety copy. No existing account or project is deleted. Back up before upgrading and keep that backup separate.

Backups must contain SQLite, every repository, LFS storage and any legacy objects directory. Restore verifies hashes and Git pointers, revokes sessions and resets absolute LFS storage paths at next startup. Single host process only; Git execution currently blocks its request loop. Large imports and concurrent-team load still need profiling before production use.

Shared test branches are implemented in the development source. Creating a branch takes the complete committed main snapshot and its history; unsubmitted local edits and checkout locks are not copied. Each branch has independent file IDs, locks and workspace paths, while Git refs share the root project repository and immutable LFS objects. Branch commits update only that branch. Branches can only be created from main.

There is deliberately no merge operation or merge API. After testing, students return to main, get latest, check out the files they need, make their intended changes and check in with a message. History shows the combined branch graph. See QA-0.4.3.md for test results.
