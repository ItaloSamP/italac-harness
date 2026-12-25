<#
.SYNOPSIS
  Installs (or updates) the agent harness into a project.

.EXAMPLE
  ./install.ps1 -Target C:\dev\my-app
  ./install.ps1 -Target C:\dev\my-app -Force     # also overwrite CLAUDE.md / AGENTS.md / settings.json
  ./install.ps1 -Target C:\dev\my-app -Pack data # also install an optional pack (optional/packs/<name>)
  ./install.ps1 -Target C:\dev\my-app -Pack data -Mcp preset:data # install data pack + Data/BI MCPs
#>
param(
  [Parameter(Mandatory = $true)][string]$Target,
  [switch]$Force,
  [string[]]$Pack = @(),
  [string[]]$Mcp = @()
)

$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
# -LiteralPath and CreateDirectory: a folder name with [ ] is not a pattern.
$Target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Target)
[void][System.IO.Directory]::CreateDirectory($Target)
$dst = (Resolve-Path -LiteralPath $Target).ProviderPath
if ($dst -eq $src) { throw 'Target is the harness itself.' }

# Fixes made inside the project copy and not yet ported to the harness repository would be overwritten.
if (-not $Force -and (Test-Path -LiteralPath (Join-Path $dst '.specs\harness\incidents.jsonl')) -and (Get-Command node -ErrorAction SilentlyContinue)) {
  & node (Join-Path $src 'scripts\incident.mjs') pending-upstream --root $dst
  if ($LASTEXITCODE -eq 3) {
    Write-Host 'Aborted: the fixes above were made in this project and not ported upstream. Port them, mark each with "node scripts/incident.mjs upstreamed --key <key>", or re-run with -Force.'
    exit 3
  }
}

# Optional packs: the ones asked for plus the ones already installed (refreshed on every run).
# Everything that can be refused is checked before the first copy, so that a refusal never leaves half of an update.
$packsTo = Join-Path $dst '.claude\packs'
$packs = @($Pack | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
if (Test-Path -LiteralPath $packsTo) { $packs += Get-ChildItem -LiteralPath $packsTo -Filter '*.json' | ForEach-Object { $_.BaseName } }
$packs = @($packs | Select-Object -Unique)
foreach ($p in $packs) {
  if ($p -notmatch '^[a-z0-9][a-z0-9_-]*$') { throw "Invalid pack name '$p'." }
  if (-not (Test-Path (Join-Path $src "optional\packs\$p\pack.json"))) { throw "Unknown pack '$p' (no optional/packs/$p/pack.json)." }
}
$mcps = @($Mcp | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
if ($mcps.Count -gt 0 -and -not (Get-Command node -ErrorAction SilentlyContinue)) { throw '-Mcp requires node on PATH.' }

# Harness-owned folders: always refreshed. Project-local agents/skills with other names are kept.
foreach ($dir in 'rules', 'agents', 'skills', 'templates', 'hooks') {
  $to = Join-Path $dst ".claude\$dir"
  [void][System.IO.Directory]::CreateDirectory($to)
  Copy-Item -Path (Join-Path $src ".claude\$dir\*") -Destination $to -Recurse -Force
}

foreach ($p in $packs) {
  $from = Join-Path $src "optional\packs\$p"
  [void][System.IO.Directory]::CreateDirectory($packsTo)
  Copy-Item -Path (Join-Path $from 'skills\*') -Destination (Join-Path $dst '.claude\skills') -Recurse -Force
  Copy-Item (Join-Path $from 'pack.json') (Join-Path $packsTo "$p.json") -Force
  Write-Host "pack     $p"
}

# Optional MCP servers or presets (e.g. -Mcp powerbi-modeling,supabase or -Mcp preset:data)
if ($mcps.Count -gt 0) {
  foreach ($m in ($mcps | Select-Object -Unique)) {
    if ($m -like 'preset:*') {
      $preset = $m.Substring(7)
      & node (Join-Path $src 'scripts\mcp.mjs') preset $preset --root $dst
    } else {
      & node (Join-Path $src 'scripts\mcp.mjs') enable $m --root $dst
    }
    if ($LASTEXITCODE -ne 0) { throw "Failed to configure MCP '$m'." }
  }
}

[void][System.IO.Directory]::CreateDirectory((Join-Path $dst 'scripts'))
foreach ($s in 'validate-harness.mjs', 'validate-task.mjs', 'incident.mjs', 'task-diff.mjs', 'gate.mjs') { Copy-Item (Join-Path $src "scripts\$s") (Join-Path $dst "scripts\$s") -Force }

# Project-owned files: never overwritten unless -Force.
$owned = @(
  @{ From = '.claude\templates\settings.harness.json'; To = '.claude\settings.json' },
  @{ From = 'AGENTS.md'; To = 'AGENTS.md' }
)
foreach ($f in $owned) {
  $to = Join-Path $dst $f.To
  if ($Force -or -not (Test-Path -LiteralPath $to)) { Copy-Item (Join-Path $src $f.From) $to -Force }
  else { Write-Host "kept     $($f.To) (exists; use -Force to overwrite)" }
}

# CLAUDE.md: constitution part only; the project section starts empty.
$claudeTo = Join-Path $dst 'CLAUDE.md'
if ($Force -or -not (Test-Path -LiteralPath $claudeTo)) {
  $text = Get-Content (Join-Path $src 'CLAUDE.md') -Raw -Encoding utf8
  $head = ($text -split "(?m)^# Project\s*$")[0]
  $project = @'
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
'@
  # UTF-8 without BOM on every PowerShell version (Windows PowerShell's -Encoding utf8 writes a BOM).
  [System.IO.File]::WriteAllText($claudeTo, $head + $project + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding $false))
}
else { Write-Host 'kept     CLAUDE.md (exists; rules still load from .claude/rules/)' }

foreach ($dir in '.specs\tasks', '.specs\docs', '.specs\logs') {
  [void][System.IO.Directory]::CreateDirectory((Join-Path $dst $dir))
}

$gi = Join-Path $dst '.gitignore'
$ignore = '.specs/logs/', 'prototypes/**/node_modules/', '.taste-skill/', '.env', '.env.*', '!.env.example', '.mcp.local.json', 'data/raw/', 'dados/', '*.parquet', '*.pkl', '*.joblib', '*.pbix'
$current = if (Test-Path -LiteralPath $gi) { Get-Content -LiteralPath $gi } else { @() }
# A last line without a newline would be glued to the first one added.
if ((Test-Path -LiteralPath $gi) -and ((Get-Content -LiteralPath $gi -Raw) -match '[^\n]\z')) { Add-Content -LiteralPath $gi -Value '' -Encoding utf8 }
foreach ($line in $ignore) { if ($current -notcontains $line) { Add-Content -LiteralPath $gi -Value $line -Encoding utf8 } }

Write-Host "Harness installed in $dst"
Write-Host 'Next: open the project in Claude Code and write what you want. Existing code is mapped on the first task, without questions.'
