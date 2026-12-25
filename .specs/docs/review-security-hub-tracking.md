# Security review: Harness Hub self-tracking slice (branch `fix/hub-live-tracking`, uncommitted)

## Verdicts

| Question | Verdict |
|---|---|
| Safe to commit? | **FAILED, not yet.** No BLOCKER and nothing reachable from a remote site. M1 (pre-existing, only partly guarded by this slice) and M2 (new) should be fixed first; both are small |
| Safe to enable the hook? | **FAILED, do not enable.** Needs M2 and M3 |

Evidence: static reading plus probes on temporary git repos and a throwaway hub on a random port. The live hub on 7331 was not touched. All secret-looking probe values were made up.

## MAJOR

### M1. A `## Files` line can commit unrelated files and key files, or nothing at all
`hub/lib/committer.mjs:73,148,172,186` (path handling pre-existing)

Card text goes to `git add --` as a pathspec. `FORBIDDEN_STAGE_RE` tests the pathspec text, not the files it expands to. Probe results in a temp repo:

| `## Files` | Committed |
|---|---|
| `.`, `*`, `:/` | `.env` (not ignored there), `config/fake.pem`, `unrelated.txt` |
| `config` | `config/fake.pem` |
| `README.md` (unchanged) | only the card file, and the card reads `COMMITTED` |

The new `FILES_NOT_FOUND` check does not stop the last row. The foreign-staged check runs before `add`, so a concurrent writer can still slip files in before `commit`. The tracker now writes folder globs into `Files` by itself (`summarizePaths`), which makes broad patterns more common.

Fix:
1. Use `git --literal-pathspecs`; refuse `.`, a leading `:` and empty results.
2. Expand folders and globs into concrete changed files (`status --porcelain -z -uall` filtered with `scopeMatch`), and apply `FORBIDDEN_STAGE_RE` to each file.
3. Refuse when no changed file other than the card would be committed.
4. Commit with `git commit -m <msg> -- <those files>`.
5. Tests: the three rows above.

### M2. Any local process or any `localhost` page can forge agent events and move cards
`hub/server.mjs:718-731`, `hub/lib/tracker.mjs:533` (new)

`POST /api/agent-events` has no authentication. A request with `Origin: http://localhost:5173` returned 202 and moved a card `PLANNING -> IN_PROGRESS`. A forged `finish` with `status: DONE` and `files: ["README.md"]` then moved it to `IN_REVIEW`, although the card declares a file that does not exist. The only check is that each listed file exists: not that it changed, nor that it is in the card's scope. This contradicts "observed is not claimed" in the spec. It cannot reach `READY_TO_COMMIT`.

Cross-site pages are blocked: foreign and `null` Origin, foreign Host and `text/plain` were all refused.

Fix:
1. On this route refuse any request that carries an `Origin` header (the hook sends none, browsers always do).
2. Require a per-hub random token, written to `.specs/logs/hub/token` and sent by the hook in a header.
3. Move to `IN_REVIEW` only if at least one listed file is inside the card's `Files` **and** the hub saw it change since the agent started.

### M3. Secret redaction misses the common forms
`.claude/hooks/hub-events.mjs:20-29`, `hub/lib/runner.mjs:26-34` (used by `tracker.mjs:467`)

Unchanged by both the hook and the server: `DB_PASSWORD=...`, `GITHUB_TOKEN=...`, `AWS_SECRET_ACCESS_KEY=...` (the `\b` fails after `_`), Google `AIza...`, Slack `xox...`, `"client_secret": "..."`, quoted values with spaces, private key blocks, CPF. The `EVIDENCE` text of a handoff would be stored in `events.jsonl` and shown on the board.

Best fix: do not send free evidence text at all; send command names and exit codes. If it stays, add to both redactors (checked against the samples above):
```js
.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED]')
.replace(/\b(AIza[0-9A-Za-z_-]{30,}|xox[abposr]-[0-9A-Za-z-]{10,})/g, '[REDACTED]')
.replace(/([A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|credential)[A-Za-z0-9_.-]*)(["']?\s*[:=]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, '$1$2[REDACTED]')
.replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[CPF]')
```
Keep the existing bearer and `user:pass@` rules. A deny list will never be complete, which is why dropping the text is preferred.

### M4. Two engines run with write approval and no sandbox (pre-existing, confirmed)
`hub/lib/runner.mjs:287,297`

Card text is the prompt, so injected text runs with these permissions. The full environment is inherited (`stripEnvKeys: []`).

Antigravity (flags confirmed with `agy --help`):
```js
: ['-p', promptArg, '--mode', 'accept-edits', '--sandbox', '--output-format', 'text'],
```
If builds do not need to write, use `--mode plan --sandbox`, as verification already does.

Cursor (**not verified**: the `agent` CLI is not installed here):
```js
args: isVerify ? ['-p', '--mode', 'plan', promptArg] : ['-p', promptArg],
```
Without `--force`, print mode may only propose edits. If so, disable cursor for builds rather than restore `--force`. Update `hub/tests/runner.test.mjs:179`. Until then the autopilot must refuse both, as the spec says.

## MINOR

| Where | Problem | Fix |
|---|---|---|
| `hub/server.mjs:37,559` | Every `localhost` port is a trusted Origin for all write routes (pre-existing), so another local app or its XSS can drive the hub | Accept only the hub's own origin |
| `hub/server.mjs:720-722`, `tracker.mjs:56-63` | `body.root` is read (`lstat` of `root/.git`) before the project is matched. On Windows a UNC path may trigger SMB authentication (not tested) | Reject UNC and non-absolute paths; match the listed projects first |
| `tracker.mjs:487,517` | Passive mode appends the raw body (up to 1 MB each) to the spool, without redaction; `state.agents` has no cap; forged events push real history out of the 4000 kept | Store only validated fields, cap both, rate limit |
| `hub/lib/store.mjs:2338`, `tracker.mjs:313-340` | A recorded gate result wins with no tie to a commit or age, and any writer can append to `gate-results.jsonl`; shown as "verified" and used to close improvement cards | Record `HEAD` and a dirty flag in `gate.mjs`; treat other commits as stale |
| `hub/lib/store.mjs:544-548` | `fileLine` keeps newlines, so an API caller (or a crafted file name on Linux) can inject card sections | Strip `\r\n` |
| `install.sh:40,60`, `install.ps1:37,49`, run by `sync-harness.mjs` | Copies follow symlinks or junctions in the target, so they can write outside it | Refuse when `.claude`, `scripts` or a destination is a link |
| `scripts/sync-harness.mjs:49-80`, `drift.mjs:107` | No lock: a change made in the target between the drift check and the install is overwritten. `uncommittedOwned` returns "clean" when git fails | Re-check before copying; fail closed |
| `hub/lib/improvements.mjs:34` | The shown command quotes the path with `"`, where PowerShell and bash still expand `$(...)` | Single quote and escape |
| `tracker.mjs:373`, `drift.mjs:68`, `committer.mjs:18` | `git status` now runs every 15 s on each opened project; repo `filter` commands are not neutralised, and `drift`/`committer` use no hardening | Share the hardened `runGit`; document that opening a project trusts its `.git/config` |
| `hub-events.mjs` `spool()` | Appends through a symlinked spool file in a hostile repo | `lstat` and refuse links |

## What leaves the session (hook)

Only to `127.0.0.1:7331` (or `HARNESS_HUB_PORT`): event, agent name and id, session hash, project root path, card ids, handoff status, file paths, agent names and up to 500 characters of evidence. No brief, reply or tool input. It reads the transcript tail locally to find the handoff block. It always exits 0 and prints nothing. Whatever process holds the port receives the data. `settings.json` and the template do not list it, so it is off. Note that `sync-harness` copies the file itself into projects.

## Checked and fine

- DNS rebinding and cross-site requests are refused (Host, Origin, Content-Type).
- Body over 1 MB is cut; invalid and `null` JSON return 400; unknown project returns 404.
- No stored XSS seen in the new templates: card and incident text is escaped, and CSP `script-src 'self'` backs it up.
- Card `## Orchestration` metadata cannot set reviewer approvals.
- Sync stops before writing on locally changed files and on unported fixes.

## Not covered

Repository tests were not run. Cursor flags, UNC and symlink behaviour were not exercised. `store.mjs`, `reconcile.mjs`, `app.js` and `components.js` were reviewed on the changed parts relevant to these questions, not line by line.

## Re-check of the fix diff (M1 to M4)

**Verdict for commit: PASS (with notes).** The four MAJOR findings are closed. The enable-hook objections (M2, M3) are removed; enabling it stays the user's decision.

Attacks ran on temporary repos and a throwaway hub with a temporary home and its own token. The live hub and the real token file were not touched. `tracker`, `sync`, `runner` and `server` tests: 62 pass, 0 fail.

| Item | Result | Attack and outcome |
|---|---|---|
| M1 commit scope | **CLOSED** | 20 patterns (`.`, `*`, `**`, `:/`, `:(glob)**`, `{.,x}`, `{,}**`, `../`, `[.]` and others): all refused. Unchanged `README.md`: refused. Foreign staged file: refused. Subfolder root and a file literally named `[a].js`: only the card's files |
| M2 forged events | **CLOSED** | No token and wrong token: 401. Any `Origin`, also the hub's own and empty: 403. Other localhost page on a write route: 403. Token not in `/api/state`. With the token, `DONE` listing an unchanged or out-of-scope file: card stays `IN_PROGRESS`. UNC root: 404 |
| M3 secrets in event text | **CLOSED** | Secrets in `SUMMARY`, `EVIDENCE` and `NEEDS` do not leave the hook (no free-text field is sent). The server redactor caught all samples that passed before |
| M4 engine flags | **CLOSED** (static) | `--force` gone, `--sandbox` added. The cursor arguments are not verified (CLI not installed) and the effect of `agy --sandbox` was not exercised |

### New or remaining MINOR (none blocks this commit)

- `hub/lib/committer.mjs` `FORBIDDEN_STAGE_RE`: a card declaring `config` committed `config/id_rsa` and `config/.npmrc`. Add `id_rsa`, `id_ed25519`, `.npmrc`, `.netrc`, `.ppk` and `*.env`.
- `.claude/hooks/hub-events.mjs` `parseHandoff`: a connection string or a JWT written under `FILES:` is sent, and `filesMissing` is stored unredacted. Reject `://` and pass file values through `redactSecrets`.
- `hub/lib/tracker.mjs` `ingestSpool`: spool lines need no token and choose their own `ts`. It takes write access inside the project (which already allows editing cards), so a web page cannot use it (read from code).

### The three MINORs left open

| Item | Before the pilot run | Before autopilot |
|---|---|---|
| Engines inherit the full environment (`runner.mjs`, `stripEnvKeys`) | **Yes, at least** strip `GITHUB_TOKEN`, `GH_TOKEN`, cloud keys and `HARNESS_HUB_*`, or start the hub from a shell without them | **Yes:** pass an allow-list |
| Gate results not tied to a commit (`scripts/gate.mjs` records no `HEAD`) | No, a person reads the result | **Yes:** record `HEAD` and dirty state, ignore stale results |
| Installers follow links (`install.sh`, `install.ps1`) | No | No, as long as autopilot only syncs through `sync-harness.mjs`, which now refuses linked paths. Fix later for direct installs |

Also before autopilot: the agents the hub runs share the user account, so they can read the token file and write `gate-results.jsonl` and the spool. The orchestrator must not accept any of those as proof on its own; it has to re-run declared gates itself, as the spec already says. If the pilot uses cursor, check its arguments against the installed CLI first.

## Round 3: changes made after the code review

**Verdict for commit: FAIL.** One regression in the committer (R3-1) can write a secret into a commit. One older hole (R3-2) runs a program from a hostile project folder. Both fixes are small. M1 to M4 as attacked before stay closed, except that R3-1 is a new way to break the purpose of M1.

Attacks ran on throwaway repositories and an in-process hub on a random port, with a temporary home and a made-up token. The live hub, the real token file and `.env` files were not touched. Tests `reconcile`, `store`, `server`, `sync`, `tracker`, `keeper`, `improvements`, `ui-contract`: 131 pass, 0 fail (they do not cover R3-1 or R3-2).

| Point | Verdict | Attack and outcome |
|---|---|---|
| 1. `lineEndingConfig`, `gitStatus` | **PASS** for the change; R3-2 is older and separate | Newlines, `!cmd`, `-c ...` and `--upload-pack` as values, a hostile system file with aliases and fsmonitor: only allow-listed values of the three keys came back. Reading the config ran none of the planted programs. `status` still runs a `filter.*.clean` from `.git/config` (known MINOR, unchanged) |
| 2. `toAdd` split in the committer | **FAIL** (R3-1) | Refused: staged rename from outside into scope, key renamed to a harmless name (from outside and inside the scope), file renamed to `.pem`, foreign staged file, foreign staged deletion. Legitimate `git mv` and `git rm` commit only their files. `git rm --cached` commits the file on disk |
| 3. Unreadable board | **PASS** | 5 kinds of damaged file, 20 write calls and 10 reads each: no file content and no parser message in any answer, one constant text, no new top-level key in `/api/state`. Board and card files unchanged, no lock left. Foreign, `null` and other-localhost origins 403, foreign Host 403, `text/plain` 415, event without token 401. 6 odd values sent through the API did not make a healthy board unreadable. Events kept meanwhile hold no free text |
| 4. Web changes | **PASS** | Improvements panel rendered with HTML in every field, `gaps` included: no raw tag. `boardProblem` goes through `textContent`. The rest of the diff was read: text values are escaped |
| 5. Sync, installers, drift | **PASS** with MINORs | 12 hostile pack names (`$(...)`, backticks, `--force`, `..`, `&`, quotes, wildcards): sync stopped each one before writing, nothing ran. The installers refused them too, except that `install.sh` ignores `...json` (a hidden file) and does a normal update. A project folder named with `$(...)`, backticks, `&` and `'` ran nothing. Links at `.claude/packs`, `.claude/hooks` and `scripts`: refused |

### Findings

**R3-1. `hub/lib/committer.mjs:59,73,191` — MAJOR — a file removed from tracking is committed with its current content (regression of this slice).**
Scenario: a card says "stop versioning `config/local.json`". The agent runs `git rm --cached`, adds the file to `.gitignore` and keeps it on disk with the real password. `git commit --only` reads the disk, so the hub commits the password, the file stays tracked and the card reads `COMMITTED`. With `autoCommitOnReady`, on by default, this needs no click. Before the split, `git add` refused the ignored path and nothing was committed. Names such as `.env` and `*.key` are still refused.
Fix (tried on a copy, all 18 scenarios: this case refused, legitimate rename and deletion still commit): before building `files`, refuse when a deleted entry still exists on disk.
```js
const kept = entries.filter((e) => e.code.includes('D') && product.includes(e.path) && existsSync(join(rootDir, e.path))).map((e) => e.path);
if (kept.length) throw new StoreError('REMOVED_BUT_ON_DISK', `...: ${kept.join(', ')}`, 422, { files: kept });
```
The same check closes R3-3. Test: `git rm --cached` of an ignored file is refused and HEAD keeps the old content.

**R3-2. `hub/lib/reconcile.mjs:60,96`, `hub/lib/committer.mjs:18`, `hub/lib/drift.mjs:66` — MAJOR — on Windows, opening a project runs a `git.exe` that sits in its folder (older than this slice).**
Scenario: the user clones a hostile repository with `git.exe` at its root and opens it in the hub. Windows looks in the working folder before `PATH`. Confirmed with a harmless marker program: it ran 6 times within 1.5 s of opening the project. Projects that were only listed did not run it. Unlike a `filter` in `.git/config`, this file arrives with a normal clone. The scan every 15 s, new in this slice, repeats it. It does not happen when the hub starts from a shell that already has `NoDefaultCurrentDirectoryInExePath`, as Claude Code sessions do, so a test there would miss it.
Fix (tried: 0 runs): at the top of `hub/lib/reconcile.mjs`, which the committer, the tracker and `drift.mjs` import, add `process.env.NoDefaultCurrentDirectoryInExePath = '1';`. Test: delete the variable, plant a program, open the project.

**R3-3. `hub/lib/committer.mjs:73,189` — MINOR — a refused commit can leave a key staged.** A tracked file replaced by a folder of the same name makes `git add` take the whole folder. The commit fails, but `src/conf/server.key` stays in the index, and a later manual `git commit` would include it. Fix: R3-1.

**R3-4. `install.ps1:20-21` — MINOR — a folder name with `[ ]` is read as a wildcard (older than this slice).** Syncing `p[1]` next to an empty `p1` installed the harness into `p1`. The sync ended with exit 4, not as a success. Fix: `-LiteralPath` for paths built from the target.

**R3-5. `hub/lib/drift.mjs:209` — MINOR — `.specs` is missing from the link check.** With `.specs` as a junction, the installer created the empty folders `docs`, `logs` and `tasks` outside the project. Fix: add `.specs/tasks`, `.specs/docs` and `.specs/logs` to the list.

Still open from before: `id_rsa` in scope is committed (`FORBIDDEN_STAGE_RE`).

### Not covered

`install.sh` ran only under Git Bash on Windows. No browser was used for the interface. The commit step still runs the project's own hooks and `scripts/gate.mjs`, by design. A key saved under a harmless name cannot be detected by name.

## Round 4: re-check of the fixes for round 3

**Verdict for commit: PASS (with notes).** R3-1 to R3-5 are closed for the paths they described. No BLOCKER or MAJOR is open. The new findings are MINOR.

Reproduced with my own scripts on throwaway repositories, a temporary home and hubs on random ports, with `NoDefaultCurrentDirectoryInExePath` removed first. The live hub, the real token file and `.env` files were not touched. Tests `committer`, `installers`, `planted-programs`, `tracker-commits-lf`, `tracker-rewrites-lf`: 28 pass, 0 fail.

| Item | Result | Evidence |
|---|---|---|
| R3-1, R3-3 | **CLOSED** | `git rm --cached` of a file (ignored or not), of a nested folder, and of a file recreated in another letter case; a file replaced by a folder (unstaged, staged, or staged with changes): all `REMOVED_BUT_ON_DISK`, index unchanged, fake secret not in HEAD. Real `git mv`, `git rm`, plain deletion and edit still commit. Between the check and `git commit` a gap of milliseconds remains; it needs another writer in the same checkout |
| R3-2 | **CLOSED** | 20 marker programs planted (`git`, `where`, `gh`, `node`, `cmd`, `taskkill`, `powershell`, engines and others) and the hub started inside that folder: none ran for state, adapters, MCP, reconcile, improvements, GitHub, scan, new project, mock run, a gate running `hostname && git --version`, or a gate timeout. None ran for 8 scripts and 2 hooks started there, nor for the 4 engines with an empty `PATH`. Control without the guard: the planted `git` ran |
| R3-4 | **CLOSED** | `p[1]`, `q[a-z]` and `[x`, new and existing: `install.ps1` writes only to the target. `install.sh` was right already when started from bash. The sync of `app[1]` ends with 0 and leaves `app1` empty |
| R3-5 | **CLOSED** for the sync | Junctions at `.specs`, its 3 folders, `.claude`, a skill and `scripts`, live and dangling: refused, nothing written outside. The installers run directly still follow links (known MINOR) |
| Key names | **CLOSED** for the names reported | `id_rsa`, `id_ed25519`, `id_ecdsa_sk`, `id_rsa.bak`, `.npmrc`, `.netrc`, `_netrc`, `.pypirc`, `.ppk`, `*.env`, in upper case too: skipped. Already tracked and changed: skipped; staged: refused; listed by exact name: refused |
| `patchIds` | **CLOSED** with a note (R4-1) | External diff, textconv, filters, aliases, pagers and fsmonitor in a hostile config: none ran. Option-like text and an unknown hash give an empty map. 240 MB of diff used 13 MB of hub memory. Over the limit it stopped at 15.2 s with an empty map and no process left |

### New findings, all MINOR

- **R4-1. `hub/lib/reconcile.mjs:59` (`gitEnv`)**: a `.git/config` that declares a partial clone makes git fetch a missing object, which runs `remote.origin.uploadpack` or `core.sshCommand`. `protocol.allow=never` does not stop it, because `protocol.file.allow=always` in the repository wins. Confirmed for `patchIds`, `gitStatus` and `log`. It needs a hostile `.git/config`, which a clone does not bring, so it ranks with the known `filter` MINOR. Fix: `GIT_NO_LAZY_FETCH: '1'` in `gitEnv` (tried: nothing ran, for `patchIds` and `log`).
- **R4-2. `hub/lib/committer.mjs:62`**: on Windows, git walks through a junction inside the scope, so files from outside the project are committed under it. A plain `git add` does the same, and a clone does not bring junctions. Fix: refuse a file whose parent folder, below the root, is a link.
- **R4-3. `hub/lib/committer.mjs:15`**: names still committed: `server.key.bak`, `server.pem.old`, `id_rsa.txt`, `work_id_rsa`, `.git-credentials`, `.aws/credentials`, `.pgpass`, `*.p8`, `*.keystore`, `.htpasswd`, `.npmrc.bak`, `.envrc`, `.docker/config.json`, `service-account.json`. Fix: add them; `.git-credentials`, `.aws/credentials`, `*.p8` and `*.key.bak` first.
- **R4-4. `hub/lib/committer.mjs:73`**: a rename that changes only letter case is refused on Windows, with a message about a removed file. This is the safe side: `commit --only` with both names would read the same file twice. Fix: only the message.

### Not covered

Linux and macOS. Real engines were not started. A pre-commit hook of the project can still change what is committed, by design.
