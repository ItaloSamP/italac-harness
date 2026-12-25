#!/usr/bin/env bash
# Installs (or updates) the agent harness into a project.
#   ./install.sh <target-dir> [--force] [--pack <name>]... [--mcp <id|preset:name>]...
set -euo pipefail

SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TARGET="${1:?usage: ./install.sh <target-dir> [--force] [--pack <name>]... [--mcp <id|preset:name>]...}"
shift
FORCE=""
PACKS=()
MCPS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --force) FORCE="--force" ;;
    --pack) PACKS+=("${2:?--pack needs a name}"); shift ;;
    --pack=*) PACKS+=("${1#--pack=}") ;;
    --mcp) MCPS+=("${2:?--mcp needs an id or preset:name}"); shift ;;
    --mcp=*) MCPS+=("${1#--mcp=}") ;;
    *) echo "unknown argument: $1" >&2; exit 1 ;;
  esac
  shift
done

mkdir -p "$TARGET"
DST="$(cd "$TARGET" && pwd)"
[[ "$DST" == "$SRC" ]] && { echo "Target is the harness itself." >&2; exit 1; }

# Fixes made inside the project copy and not yet ported to the harness repository would be overwritten.
if [[ "$FORCE" != "--force" && -f "$DST/.specs/harness/incidents.jsonl" ]] && command -v node >/dev/null; then
  if ! node "$SRC/scripts/incident.mjs" pending-upstream --root "$DST"; then
    echo "Aborted: the fixes above were made in this project and not ported upstream." >&2
    echo "Port them to the harness, mark each with: node scripts/incident.mjs upstreamed --key <key>  (or re-run with --force)." >&2
    exit 3
  fi
fi

# Optional packs: the ones asked for plus the ones already installed (refreshed on every run).
# Everything that can be refused is checked before the first copy, so that a refusal never leaves half of an update.
if [[ -d "$DST/.claude/packs" ]]; then
  for f in "$DST/.claude/packs/"*.json; do if [[ -e "$f" ]]; then PACKS+=("$(basename "$f" .json)"); fi; done
fi
SPLIT_PACKS=()
if [[ ${#PACKS[@]} -gt 0 ]]; then
  for raw in "${PACKS[@]}"; do
    IFS=',' read -ra items <<< "$raw"
    for p in "${items[@]}"; do
      [[ -z "$p" ]] && continue
      [[ "$p" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || { echo "Invalid pack name '$p'." >&2; exit 1; }
      [[ -f "$SRC/optional/packs/$p/pack.json" ]] || { echo "Unknown pack '$p' (no optional/packs/$p/pack.json)." >&2; exit 1; }
      SPLIT_PACKS+=("$p")
    done
  done
fi
if [[ ${#MCPS[@]} -gt 0 ]]; then command -v node >/dev/null || { echo "--mcp requires node on PATH." >&2; exit 1; }; fi

# Harness-owned folders: always refreshed. Project-local agents/skills with other names are kept.
for dir in rules agents skills templates hooks; do
  mkdir -p "$DST/.claude/$dir"
  cp -R "$SRC/.claude/$dir/." "$DST/.claude/$dir/"
done

if [[ ${#SPLIT_PACKS[@]} -gt 0 ]]; then
  while IFS= read -r p; do
    mkdir -p "$DST/.claude/packs"
    cp -R "$SRC/optional/packs/$p/skills/." "$DST/.claude/skills/"
    cp "$SRC/optional/packs/$p/pack.json" "$DST/.claude/packs/$p.json"
    echo "pack     $p"
  done < <(printf '%s\n' "${SPLIT_PACKS[@]}" | sort -u)
fi

# Optional MCP servers or presets (e.g. --mcp powerbi-modeling --mcp preset:data)
if [[ ${#MCPS[@]} -gt 0 ]]; then
  for raw in "${MCPS[@]}"; do
    IFS=',' read -ra items <<< "$raw"
    for m in "${items[@]}"; do
      [[ -z "$m" ]] && continue
      if [[ "$m" == preset:* ]]; then
        node "$SRC/scripts/mcp.mjs" preset "${m#preset:}" --root "$DST"
      else
        node "$SRC/scripts/mcp.mjs" enable "$m" --root "$DST"
      fi
    done
  done
fi

mkdir -p "$DST/scripts"
for s in validate-harness.mjs validate-task.mjs incident.mjs task-diff.mjs gate.mjs; do cp "$SRC/scripts/$s" "$DST/scripts/$s"; done

# Project-owned files: never overwritten unless --force.
copy_owned() {
  if [[ "$FORCE" == "--force" || ! -e "$DST/$2" ]]; then cp "$SRC/$1" "$DST/$2"
  else echo "kept     $2 (exists; use --force to overwrite)"; fi
}
copy_owned ".claude/templates/settings.harness.json" ".claude/settings.json"
copy_owned "AGENTS.md" "AGENTS.md"

# CLAUDE.md: constitution part only; the project section starts empty.
if [[ "$FORCE" == "--force" || ! -e "$DST/CLAUDE.md" ]]; then
  awk '/^# Project[[:space:]]*$/ {exit} {print}' "$SRC/CLAUDE.md" > "$DST/CLAUDE.md"
  cat >> "$DST/CLAUDE.md" <<'EOF'
# Project

<!-- Project-specific. Filled in on the first task; correct what is wrong. -->

## What this is

## Commands
| Purpose | Command |
|---------|---------|
| Dev | |
| Test (scoped) | |
| Build | |

## Verification
Kind: <web | mobile | dashboard | pipeline | analysis | cli-lib | infra>

| Gate | Command | Baseline |
|------|---------|----------|

| Surface | Proves it | Command or step |
|---------|-----------|-----------------|

Delivered means:

## Conventions

## Standing instructions
<!-- Empty = solo default: gated work lands on the local main line, one commit per task; push asks once. Write "always push when green" to push without asking, or "collaboration mode" for branch + PR with layered commits. -->

## Context index

## Lessons learned
EOF
else
  echo "kept     CLAUDE.md (exists; rules still load from .claude/rules/)"
fi

mkdir -p "$DST/.specs/tasks" "$DST/.specs/docs" "$DST/.specs/logs"

touch "$DST/.gitignore"
# A last line without a newline would be glued to the first one added.
[[ -s "$DST/.gitignore" && -n "$(tail -c 1 "$DST/.gitignore")" ]] && echo >> "$DST/.gitignore"
for line in ".specs/logs/" "prototypes/**/node_modules/" ".taste-skill/" ".env" ".env.*" "!.env.example" ".mcp.local.json" "data/raw/" "dados/" "*.parquet" "*.pkl" "*.joblib" "*.pbix"; do
  tr -d '\r' < "$DST/.gitignore" | grep -xF -- "$line" > /dev/null || echo "$line" >> "$DST/.gitignore"
done

echo "Harness installed in $DST"
echo "Next: open the project in Claude Code and write what you want. Existing code is mapped on the first task, without questions."
