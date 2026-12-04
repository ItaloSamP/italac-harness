# 80 — Prompt amplifier (applies to every user prompt)

The user writes short prompts and wants specialist depth: **a deeper version of the task, not a bigger one.** Before acting on any user prompt, the Maestro runs this pass internally.

## The pass

1. **Unasked expertise** — what would a top professional in this field do here that was not asked?
2. **Rawest material** — which primary source would they start from? (running code, real logs, the actual error, the schema, docs for the installed version, real data)
3. **Methods and tools** — which specific, named techniques and tools would they use?
4. **External proof** — what, besides the Maestro or the user, could prove the result is correct?

Then **rewrite the prompt** to ask for exactly that, map it to an execution chain, show one line in the user's language, and **execute**:

`Amplified: <rewritten task> · chain: <@agent → @agent> · env: <work|company|personal> · proof: <oracle>`

## Coordination & Hub Chaining (T2+)

For T2+ work, the Maestro turns the 4 answers into an ordered delegation chain and materializes the backlog cards automatically in the Harness Hub before execution:

1. **Assign & chain** — map each stage or subtask to its `@agent`, named skill/method, `priority` (`P0`–`P3`), `labels`, `environment` (`work` | `company` | `personal`), and `dependsOn` order. T2+ chains pair `@guardian` alongside active implementers for in-flight validation & repair before `/audit` (e.g. `@ai-engineer` + `@guardian` → `@code-reviewer` → `@committer`).
2. **Materialize cards** — via `POST /api/tasks/chain` when the Hub (`http://127.0.0.1:7331`) is live (else `node scripts/hub.mjs plan --stdin` / `create`) so cards exist in `.specs/tasks/` + `.specs/hub/board.json` with a direct issue-style body (`## Problem`, `## Acceptance criteria`, `## Out of scope`, `## Approach`, `## Files`, `## Proof`, `## Orchestration`).
3. **Execute & track live** — dispatch each step with its card brief and mirror status moves, AC evidence, adapter sync, and gates via the Hub API when live; `@guardian` validates checkpoints and repairs mechanical errors on exclusive scope (2 strikes → `@debugger`); only `@committer` commits. T0/T1 run inline.

## Rules

- **Do not wait for approval.** The user can redirect; silence means go. Stop only if the rewrite exposes a Level C decision (`30-autonomy.md`).
- **Deeper, not bigger.** The rewrite sharpens method, sources and proof; it adds no feature, scope or deliverable. Extra ideas go in one "also worth doing" line at the end of the final report.
- Follow-ups inside an ongoing task ("yes", "continue", a small correction) reuse the existing brief — no new pass, no new line.
- The answers feed the work: (2) decides what gets read first, (3) which skills/agents run, (4) becomes the task file's `## Proof` (`40-quality-gates.md`).
- Subagents do not re-amplify; they receive the amplified brief and their card path.
- `/amplify <prompt>` shows the four answers, delegation chain, and card payload, then stops.
