# Code review: Harness Hub tracking slice

- **Date:** 2026-12-25. **Branch:** `fix/hub-live-tracking`, uncommitted. **Spec:** `spec-hub-self-tracking.md`.
- **Verdict: CHANGES REQUIRED.** 1 BLOCKER, 8 MAJOR, 7 MINOR.
- **How:** every finding marked "ran" was reproduced in temporary repositories with the code of this worktree. Runs that could be affected by finding 1 were repeated with `core.autocrlf=false`; the results stated below hold in that mode.
- Security was reviewed separately and is not repeated.

## BLOCKER

**1. `hub/lib/reconcile.mjs:73` (used by `hub/lib/tracker.mjs:378`) — BLOCKER — on Windows the hub sees changes nobody made.**
`runGit` sets `GIT_CONFIG_NOSYSTEM=1`. Git for Windows keeps `core.autocrlf=true` in the system config, so the hub's `git status` compares CRLF files as if conversion were off. Files that git itself has just written (checkout, reset, merge) read as modified.
Confirmed (ran): 20 files rewritten by git with identical content. `git status` reported 0 changes, the hub reported 20, and a planned card moved to IN_PROGRESS with "20 arquivos alterados", marked verified. Same result 2 s later. With `core.autocrlf` set in the repository, true or false, the hub reported 0. This machine has the setting only in the system file. The same false change also feeds `state.seen`, which `settleClaim` uses to confirm an agent's claim (read only).
Fix: read the effective `core.autocrlf`, `core.eol` and `core.safecrlf` once without `GIT_CONFIG_NOSYSTEM` and pass them with `-c`; or drop NOSYSTEM for `status`, since GIT_HARDENING already overrides the dangerous keys. Have the security reviewer confirm the choice. Add a test that sets the system config through `GIT_CONFIG_SYSTEM`.

## MAJOR

**2. `hub/lib/tracker.mjs:303` and `:314` — MAJOR — every commit made through the hub creates a false "Trabalho sem card" draft.**
The commit is matched only against open cards. `commitTask` has already moved the card to COMMITTED, so its files have no owner and `upsertDraft` runs.
Confirmed (ran): commit through `commitTask`, one scan, board has the COMMITTED card plus a draft for the same file.
Fix: match commits against COMMITTED and SHIPPED cards too (by id, title, or a hash recorded by `commitTask`), record the event there, and do not pass those files on as unowned.

**3. `hub/lib/tracker.mjs:352-357` — MAJOR — the tracker overwrites Files that the user wrote in a draft.**
The draft's own text tells the user to complete it. Reuse checks only "not archived and PLANNING", not the `rascunho` label or whether Files changed.
Confirmed (ran): user set Files to `lib/**, docs/x.md` and removed the label; the next unowned change replaced them with `lib/one.js, other/z.js`.
Fix: reuse the draft only while it has the label and its Files equal the last value the tracker wrote; otherwise forget it and start a new one.

**4. `hub/lib/tracker.mjs:299-315` and `:380` — MAJOR — old commits count as new work, and one commit counts once per worktree.**
Any commit in `before.head..head` is treated as new. There is no check of commit hash already seen, nor of commit date against card creation (`matchCommit(t, commit, 0)` disables it).
Confirmed (ran), three effects:
- Checking out an old branch moved a newer PLANNING card to IN_PROGRESS.
- A reviewer returned a card to IN_PROGRESS; merging the same commit into main put it back in IN_REVIEW.
- An undone commit was applied again: undo, edit a file (this clears the hold at `:243`), then the same commit reaches a third worktree, card goes to IN_REVIEW. The spec says an undone fact is not applied again.
Fix: keep the processed hashes in the state and skip a repeated hash; ignore commits older than the card; block an undone hash permanently, independent of `hold`.

**5. `hub/lib/committer.mjs:183` — MAJOR — a card with a staged rename or deletion can no longer be committed (regression).**
`git add` is called with paths that are in neither the index nor the disk.
Confirmed (ran): `git mv` and `git rm` both end in `GIT_COMMIT_FAILED: pathspec 'src/a.js' did not match any files`. The committer from HEAD commits the same `git mv` case. The existing test only covers an unstaged deletion.
Fix: pass to `add` only paths that exist on disk or in the index (`ls-files`); keep the full list for `commit --only`. Test `git mv` and `git rm`.

**6. `hub/lib/store.mjs:709` (fallback) with the unattended writes of `hub/lib/tracker.mjs:251` — MAJOR — an unreadable `board.json` is erased by the next scan.**
`readBoard` returns an empty board when the JSON does not parse, and the next write saves it. The fallback is older than this slice, but until now a user action was usually needed; the tracker now writes by itself. `board.json` is versioned, so a merge conflict is a realistic trigger.
Confirmed (ran): conflict markers in `board.json`, one file changed, one scan. Only the moved card remained in the board. Another card went from T3 with sensitive surface to T2 without it, which also removes its required security review.
Fix: distinguish "missing" from "unreadable"; when unreadable, refuse every write with a clear error, keep the file, and show it in the tracker status.

**7. `scripts/sync-harness.mjs:73-79` with `hub/lib/drift.mjs:58` — MAJOR — sync can apply half of an update.**
A pack installed in the project but no longer in the harness is skipped by the drift check, while the installer throws on it after copying rules, agents, skills, templates and hooks, and before copying scripts.
Confirmed (ran, Windows installer): exit 1, rule already at v2, `task-diff.mjs` still at v1, no result recorded. Each retry fails the same way. `install.sh:58` has the same order (read only).
Fix: check all packs before the first copy, in sync and in both installers; record a failed result whenever the installer exits non-zero.

**8. `hub/lib/drift.mjs:146-147` — MAJOR — a file removed from the harness stays active in the projects and reads "Em dia".**
The leftover goes to `localOnly`, which affects no state and is not printed. A removed rule is still loaded by the project.
Confirmed (ran): after removing a rule, `--check` and sync both exit 0 without naming it, the file is still in the project, and the card state is `in_sync`, so the improvement can close.
Fix: a `localOnly` path that exists in the harness history is `removed_upstream`; count it as pending and list it. Delete only when its content is a known harness version; otherwise report a conflict.

**9. `hub/lib/improvements.mjs:46` and `:79` — MAJOR — old proofs close a new fix.**
Neither the gate result nor the last sync is compared with the time of the fix. The spec requires a passing validator after the last sync.
Confirmed (ran): gate and sync recorded, then a fix committed and copied by hand. `assertClosable` accepted it while the validator in the project exited 1.
Fix: store the harness commit in each gate and sync result and require it to contain the last commit that touched the card's files.

## MINOR

1. `hub/lib/tracker.mjs:538` — offline dispatches older than 10 minutes are dropped while the spool is read, because age is measured against now. Two dispatches read 20 minutes later: only the second card moved (ran). Fix: compare with the time of the incoming event.
2. `hub/lib/tracker.mjs:526` — an agent event moves an archived card to IN_PROGRESS, where the board does not show it (ran). Fix: `advance` ignores archived cards.
3. `hub/lib/tracker.mjs:729` — the spec says scans run every 15 s and on file events; only the timer exists (read only). Fix: call `scan` from the watcher, or correct the spec.
4. `hub/lib/keeper.mjs:73` — the spec lists "archive a cancelled card" as a safe action applied by the keeper; cancelled cards are filtered out first (read only). Only the existing 7-day cleanup archives them. Fix: implement it or correct the spec.
5. `hub/lib/tracker.mjs:308` with `:612` — undoing a commit move does not restore the TBD that the tracker replaced in Files (read only). Fix: store the previous Files in the event.
6. `hub/lib/tracker.mjs:702` — the lock trusts any live pid. After a crash, a reused pid leaves the project in passive mode until that process ends (read only). Fix: refresh `at` on each scan and treat an old lock as dead.
7. `hub/web/app.js`, `scheduleRefresh` — while a field of the drawer keeps focus the whole page stops refreshing, with no sign that it is stale (read only). Fix: update everything except the drawer, or show a notice.

## Test gaps

The suite passes with findings 1 to 9 present. Missing cases: system `autocrlf`; scan after `commitTask`; edited draft; branch checkout; same commit in two worktrees; staged rename; corrupt board; pack removed; file removed upstream; proof older than the fix. The undo test covers only a repeated file change, not a repeated commit.

## Out of scope (older than this slice)

`board.json` is read, changed and written without a lock between processes. Two processes updating different cards lost 60 of 300 updates immediately in one run (ran). The hub plus `scripts/hub.mjs` is such a pair, and the tracker adds writes. It deserves its own card.

## Not reviewed

UI in a browser (code read only); `install.sh` was not run; real agent engines; the live hub on 7331.

## Round 2 (fix re-check, 2026-12-25)

**Verdict: CHANGES REQUIRED.** 8 of the 9 main findings are closed. Finding 4 is open for rebase and amend. 3 new MINOR.

The three round 1 scripts ran again on the new code, plus a fourth one for the areas named in the brief. All in temporary folders.

| # | State | How it was checked |
|---|---|---|
| 1 | CLOSED | Ran: 20 files rewritten by git under system `autocrlf=true`; the card stayed in PLANNING. Read: only three keys come back, each with a fixed list of values |
| 2 | CLOSED | Ran: commit through the hub, no draft. See new MINOR A for commits made outside the hub |
| 3 | CLOSED | Ran: the edited draft kept its Files; new work went to a second draft |
| 4 | **OPEN, MAJOR** | See below |
| 5 | CLOSED | Ran: `git mv` and `git rm` commit, same result as the committer from HEAD |
| 6 | CLOSED | Ran: damaged file kept, no card moved, reason shown. Start and finish queued meanwhile appeared once each after repair and three more scans, and the card reached IN_REVIEW. Read: writes check the board before touching a card file |
| 7 | CLOSED | Ran: sync exits 3 before copying; `install.sh` exits 1 with the rule still at the old version, and installs normally without the pack |
| 8 | CLOSED | Ran: leftover file is reported (also with CRLF, and when edited in a project with git); `--check` exits 2, sync 4. Three files the project added, one of them with the path of a removed harness file, were not flagged |
| 9 | CLOSED | Ran: old proofs refused; gate and sync after the fix close; an unrelated later commit does not reopen; a gate on a dirty tree is refused; a merge that brings another commit on the file reopens |

MINORs 1, 2 and 5 of round 1: closed. 1 and 2 ran; 5 by reading the code and its test.

### Finding 4, what remains

`hub/lib/tracker.mjs:408-409` and `:313` — MAJOR — a commit is identified by its hash and dated by its committer date. Rebase and amend change both, so old work counts as new.

Ran:

| Case | Before | After rebase | After an amend that changes only the message |
|---|---|---|---|
| Reviewer returned the card | IN_PROGRESS | IN_REVIEW | IN_REVIEW |
| Commit undone, then a file edited | IN_PROGRESS | IN_REVIEW | IN_REVIEW |
| Commit undone, nothing edited | PLANNING | PLANNING | PLANNING |

Also ran: a day-old branch rebased now moved a card created after that work from PLANNING to IN_PROGRESS.

Rebase is part of the normal flow here, since the base often moves before a merge.

What is closed: checkout of an old branch, the same hash in several worktrees, an undone hash reaching a third worktree. Growth is bounded: 5000 hashes; the undone list grows only with user actions.

Fix: use the author date (`%aI`) for age, which rebase and a plain amend keep. Identify a commit by its content as well as its hash, for example `git patch-id --stable`, in `commits` and `undoneCommits`. An amend that changes the content has another patch id and still counts as new work. Test rebase and message-only amend after a reviewer return and after an undo.

### New findings

- **A.** `hub/lib/tracker.mjs:317` — MINOR — a commit made with git, whose subject has neither the card id nor its title, still creates a false draft when the card reaches COMMITTED before the next scan (ran). Fix: for a commit, also match COMMITTED cards by Files when the card was moved recently.
- **B.** `hub/lib/tracker.mjs:544` — MINOR — after the board is repaired, a direct finish can arrive before the scan that reads the queued start (window of up to 15 s). The claim is dropped and the agent shows as working for up to 6 h (ran). Fix: read the spool before accepting a direct event.
- **C.** `hub/lib/committer.mjs:59` — MINOR — a new file that was staged and then deleted from disk (`AD`) makes the commit fail, and its entry leaves the index (ran). Fix: leave `AD` paths out of the `commit --only` list.

### Not verified

The new banner in a browser. Repositories with Git LFS: the filter definitions may live in the system config, which the hub still leaves out, so the false change of finding 1 may remain there. The full suite was not run, by instruction.

## Round 3: CHANGES REQUIRED (one message, MAJOR)

Finding 4 and MINORs A, B and C are CLOSED. The new refusal `REMOVED_BUT_ON_DISK` gives advice that deletes a file in a case-only rename.

### Rewrites (all ran in throwaway repositories)

| Case, card returned by a reviewer to IN_PROGRESS | Card after | Reading |
|---|---|---|
| Rebase, also over an edit near the same lines | IN_PROGRESS | right |
| Amend of the message | IN_PROGRESS | right |
| Amend of the content | IN_REVIEW | right |
| Single-commit squash (project test) | IN_PROGRESS | right |
| Multi-commit squash, by merge or in place | IN_REVIEW | known limit, MINOR |
| Revert | IN_PROGRESS | right |
| Revert of the revert | IN_PROGRESS | same patch id as the first commit, MINOR |
| Merge without fast-forward | IN_PROGRESS | right |
| Merge and empty commits that name a PLANNING card (project test) | PLANNING | right |
| Amend of indentation only | IN_PROGRESS | known limit, MINOR |
| New commit of indentation only | IN_REVIEW | right |

After an undo: rebase and message amend, with or without an edit, leave the card where it was. A revert after an undo moves PLANNING to IN_PROGRESS, because the files did change.
A day-old branch rebased now leaves a newer card in PLANNING. Empty files, mode changes and deletions each get their own patch id.

### New findings

- `hub/lib/committer.mjs:77` — MAJOR — with `git mv Foo.js foo.js` on Windows the old name still resolves on disk, so the commit is refused and the message says "Apague do disco ou faça este commit no terminal". Ran: deleting the printed path removes the renamed file, and the next hub commit takes only the deletion. HEAD loses the file and the card reads COMMITTED. A folder renamed by case does the same. The content survives in the index and in the previous commit. Fix: when another entry has the same path apart from letter case, say that only the case changed and that the commit must be made in the terminal, and never suggest deleting. The refusal itself is right: `git commit --only` answers "nothing to commit" for this rename, while a plain `git commit` works. Add a test for a file and a folder.
- `hub/lib/tracker.mjs:339-343` — MINOR — a commit that names no card, made within 10 minutes of a COMMITTED card with a wide scope (`src/**`), is recorded on that card even when unrelated, and gets no draft (ran). No status moves, an open card that covers the file wins, and work seen before its commit still gets a draft. Fix if cheap: attach only when the card has no commit event yet.

### Known limits

None is a MAJOR. Indentation-only amend and multi-commit squash are in the table. An amend whose author date precedes the first scan or the card does not reach IN_REVIEW (read in `tracker.mjs:424` and `:317`, not run); the card can be moved by hand.

### Tests

No test or assertion that I had read in earlier rounds is missing (65 names, 226 assertion lines). Against HEAD one test name is gone: `quickCreate` in `store.test.mjs` was rewritten for the new "files not known" rule and keeps its assertions. No test is skipped except the Windows-only ones. The tracker and committer files: 78 of 78 pass.

### Round 3, closing check: APPROVED

- `committer.mjs` `CASE_ONLY_RENAME`: CLOSED. My reproduction, for a file and a folder, now gets the new message; it does not suggest deleting. Ordinary deletions, `git rm`, `git mv` and a folder replaced by a file still commit.
- `tracker.mjs` `hasCommit`: CLOSED. The unrelated commit gets a draft and the committed card keeps one commit event.
- `GIT_NO_LAZY_FETCH`: no objection, by reading. In a partial clone with missing blobs, patch ids fall back to the hash.
- `committer.mjs:15` — MINOR — the wider name list also catches ordinary files: `.envrc`, which many projects commit, and names such as `service-accounts.schema.json`. A project `.npmrc` was already caught. Nothing in `hub/web` reads `skippedFiles`, so the card reads COMMITTED and the person is not told. Fix: show the skipped names after the commit, and mention them in `FILES_NOT_FOUND` when they are the only files of the card.

Ran: `committer.test.mjs` and `tracker-rewrites-lf.test.mjs`, 17 of 17 pass.
Also approved: `hub/web/components.js:1219`, a card with `filesPending` is listed under "Ainda não pode começar". It matches the server, which gives the same card the reason "Falta detalhar os arquivos" (`state-machine.mjs:761`).
