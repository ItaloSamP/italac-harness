# Security audit: Hub redesign (browse/open/base, reconcile, web UI)

Verdict: PASSED_WITH_NOTES for the new filesystem surfaces. FAILED on one MAJOR (git config code execution). Counts: BLOCKER 0, MAJOR 1, MINOR 4, NIT 1.

Method: code read of uncommitted diff plus throwaway PoCs in the OS temp dir (no Hub server started; manager and git exercised directly; temp dirs removed; no processes left running).

## Findings

### MAJOR-1 hub/lib/reconcile.mjs:45-61 and :70-77 — CONFIRMED (PoC) — code execution via untrusted repo config
Entry: GET /api/reconcile (or apply) on a workspace the user opens (any folder under C:\Estudos, e.g. a freshly cloned repo). runGit runs `git log` with the repo's own `.git/config` in force. A repo with `log.showSignature=true`, `gpg.program=<script>` and a commit carrying a `gpgsig` header makes `git log` execute the script. PoC: marker file was written by `git -c core.quotepath=off log --max-count=5 --no-color --name-only --pretty=...` run through execFile exactly as runGit does. Impact: arbitrary command as the user from a merely "opened" project; the Hub's trust model (browse any folder in the home root) widens the exposure.
Fix: add `--no-show-signature` to the `log` args (PoC re-run: no execution). Also harden runGit generically: `-c log.showSignature=false -c core.fsmonitor=false -c core.hooksPath=NUL -c protocol.allow=never -c diff.external= -c core.pager=cat`, env `GIT_CONFIG_NOSYSTEM=1`, `GIT_PAGER=cat`, `GIT_EXTERNAL_DIFF` unset, `GIT_ASKPASS` unset; keep GIT_OPTIONAL_LOCKS=0. Consider requiring `safe.directory` semantics stay default (do not add `safe.directory=*`). Regression test: fixture repo with showSignature+gpg.program marker script; assert marker absent after detectDivergence.
Same class (lower risk, pre-existing): hub/lib/workspaces.mjs:914 `git init` in a new empty folder; no config involved.

### MINOR-1 hub/lib/workspaces.mjs:197-252 — PLAUSIBLE — readGitBranch follows `.git` pointer files to any path
A folder with `.git` file `gitdir: <any dir>` makes browse() read `<dir>/HEAD` anywhere and return its first line as `gitBranch` (only files named HEAD; leaks at most one line). Fix: require the resolved gitdir to be inside the ceiling or ignore pointers in browse.

### MINOR-2 hub/lib/workspaces.mjs:706-736 and store.mjs:1085 — PLAUSIBLE — opening a folder writes into it
openPath on any non-hidden folder inside the ceiling creates a store (`.specs/tasks` mkdir) and a watcher in a folder that never was a project. Level C guidance (writes to real systems) argues for a read-only "probe" until the user confirms creating `.specs`. Also pinnedRoots.set (line 732) happens before selectWorkspace; failure leaves a stale pinned entry.

### MINOR-3 hub/server.mjs:484-500 — PLAUSIBLE — CSRF/Origin policy trusts any localhost port; empty Content-Type with body passes
Origin must match 127.0.0.1/localhost on any port, so another local web app (any port) can drive the Hub. Browsers always send Origin on cross-origin POST, so remote pages are blocked (Origin `null` also blocked); text/plain POST gets 415. Fix: pin Origin to the Hub's own port, and require `application/json` whenever a body exists.

### MINOR-4 hub/lib/reconcile.mjs:371-404, 514-531 — PLAUSIBLE — undo file lives in the (untrusted) workspace
`.specs/logs/reconcile-undo.json` is read from the workspace; a planted file can supply a record with its own `root` and token, steering status moves (own workspace only; TASK_ID_RE blocks traversal in apply, but undo items from the file are passed to store.getTask/appendLog unvalidated and an invalid id throws outside the try, giving a 500). If `.specs/logs` is a junction, writeFileSync follows it (non-atomic, no containment check). Fix: validate item.taskId with TASK_ID_RE, validate status values against FORWARD_CHAIN, prefer in-memory-only tokens or sign the file; use atomicWriteFile and lstat the logs dir.

### NIT-1 workspaces.mjs:717 — openPath('PROJ') (case variant) returns WORKSPACE_NOT_FOUND because id comes from the typed name. Functional only.

## Surface 1: path confinement (CONFIRMED by PoC, held)
Tested on Windows through createWorkspaceManager (home = temp, sibling `home2`, junction `junc` to outside): `..`, `proj\..\..`, `../home2`, absolute outside path, `/Windows`, `C:/Windows`, `D:\`, `\\?\C:\Windows`, `\\localhost\c$`, junction and junction child, NUL byte, 2000-char path, `%2e%2e` / `%2f` (not decoded again, so just not found), ADS `proj::$DATA` / `proj:ads`, 8.3 `PROJ~1`, trailing dot/space: all rejected (PATH_TRAVERSAL/PATH_NOT_FOUND/INVALID_PATH). Case variants (`PROJ`) correctly accepted as the same folder. `openPath('junc')` and `setBase('junc')` blocked via realpath check (workspaces.mjs:593-604). Browse entries re-check realpath per child (line 661). Residual: TOCTOU between realpath check and later readdir/store use (junction swap) is possible only for a local attacker already able to write under C:\Estudos; PLAUSIBLE, not exploitable remotely.

## Surface 1b: browser-origin attacks
server.mjs:472-479 Host allowlist (127.0.0.1/localhost/[::1]) blocks DNS rebinding for all routes including GET browse and SSE. No `Access-Control-*` headers exist (grep), so cross-origin pages cannot read browse results. Mutations require JSON content type and matching Origin (MINOR-3 for residual).

## Surface 2: reconcile
git is invoked via execFile with an argument array (no shell); every argument is constant or numeric; no user value reaches git (taskIds are regex-checked and recomputed server-side). Windows PATH poisoning check: a `git.exe` placed in the workspace cwd was NOT executed (PoC: real git ran). Apply writes only task files and log lines through store.moveTask/toggleAc (TASK_ID_RE confined) and the undo file under `.specs/logs`; it cannot write outside the workspace except via a junctioned `.specs/logs` (MINOR-4). Undo token: 128-bit random, hex-validated, bound to store.rootDir. Hardening list is under MAJOR-1.

## Surface 3: web XSS (PLAUSIBLE-negative, by reading)
All dynamic values reviewed (folder names, breadcrumbs, commit subjects, task titles, issue-template values, copy payload) pass through `escapeHtml` (components.js:8, escapes & < > " '), including attribute contexts (`data-copy`, `data-task-id`, aria-label) and the pre-block. Unescaped interpolations seen are constants or whitelisted enums (`conf` is checked against high/medium/low at components.js:1115; `data-nav-store` keys are internal). No inline handlers, `javascript:` or eval. No `querySelector` built from disk-derived values was found in the sampled hits (not every one of the 28 template-selector hits was traced). The new publish UI makes no network call: `renderPublishConfirm` only builds text and copies to clipboard; the publish button is disabled.

## Rules check (60-security.md)
1 secrets: none seen. 2 boundary: path and ids validated. 3 queries/shell: arg arrays. 4 authN: loopback tool, Host/Origin guard. 5 paths: confined. 8 errors: generic messages. 12 banking data: no real rows touched. Level C: no push/PR/deploy introduced; MINOR-2 is the only write-widening note.

## Not covered
Full trace of every `querySelector` template in app.js; a live Hub instance (HTTP-level PoCs were replaced by direct manager/git PoCs); `store.mjs` write behavior on open (read only the mkdir line); dependency audit (zero-dependency project).

## Re-check (fix diff, reconcile.mjs runGit + readCommits)
Result: MAJOR-1 CLOSED (CONFIRMED by PoC). Counts now: BLOCKER 0, MAJOR 0, MINOR 4 (open, accepted risk), NIT 1. Verdict: PASSED_WITH_NOTES.
- PoC rerun with the patched args/env (GIT_HARDENING, GIT_CONFIG_NOSYSTEM=1, GIT_PAGER=cat) against a repo with forged gpgsig commit, `log.showSignature=true`, and `gpg.program`, `core.fsmonitor`, `core.pager` all pointing to a marker script: no marker in both variants, with `--no-show-signature` and without it (so `log.showSignature=false` alone also closes it; defense in depth holds). `rev-parse --show-prefix` and `log` still return correct output.
- `core.hooksPath=/dev/null` on Windows Git: harmless. Git for Windows resolves it as a path that does not exist, so no hooks run; `git log` on the harness repo works with it. Read-only commands run no hooks anyway. Optional: `NUL` is the native equivalent, not required.
- Regression test 'does not execute gpg.program from an untrusted repo config while reading history' passes (`node --test hub/tests/reconcile.test.mjs`). Caveat: the assertion is guarded by `controlRan`; if the control run does not fire the script on some machine, the test passes vacuously. Acceptable (control proved it fires here).
- MINORs: none must be fixed before commit. MINOR-4 (undo file taskId validation, 500 on invalid id) is the cheapest to fix later.
