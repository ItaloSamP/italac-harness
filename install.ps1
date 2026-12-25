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
# Windows PowerShell quotes "C:\my app\" so that a program reads the last \" as part of the path. A drive root keeps its separator.
if ($dst -ne [System.IO.Path]::GetPathRoot($dst)) { $dst = $dst.TrimEnd('\', '/') }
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
  if (-not (Test-Path -LiteralPath (Join-Path $src "optional\packs\$p\pack.json"))) { throw "Unknown pack '$p' (no optional/packs/$p/pack.json)." }
}
$mcps = @($Mcp | ForEach-Object { $_ -split ',' } | Where-Object { $_ })
if ($mcps.Count -gt 0 -and -not (Get-Command node -ErrorAction SilentlyContinue)) { throw '-Mcp requires node on PATH.' }

# Copies pairs <from in the harness>, <to in the project>. With node, a file whose text did not change is left alone and
# the project's line endings are followed (copyOwned in hub/lib/drift.mjs); without node, a plain copy.
function Copy-Files([string[]]$Pairs) {
  if (Get-Command node -ErrorAction SilentlyContinue) {
    Push-Location -LiteralPath $dst
    try { & node (Join-Path $src 'hub\lib\drift.mjs') --copy . @Pairs } finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw "Copy failed (exit $LASTEXITCODE)." }
    return
  }
  for ($i = 0; $i -lt $Pairs.Count; $i += 2) {
    $from = if ([System.IO.Path]::IsPathRooted($Pairs[$i])) { $Pairs[$i] } else { Join-Path $src $Pairs[$i] }
    $to = Join-Path $dst $Pairs[$i + 1]
    if (Test-Path -LiteralPath $from -PathType Container) {
      [void][System.IO.Directory]::CreateDirectory($to)
      Get-ChildItem -LiteralPath $from -Force | Copy-Item -Destination $to -Recurse -Force
    } else {
      [void][System.IO.Directory]::CreateDirectory([System.IO.Path]::GetDirectoryName($to))
      Copy-Item -LiteralPath $from -Destination $to -Force
    }
  }
}

# Harness-owned folders: always refreshed. Project-local agents/skills with other names are kept.
$dirs = 'rules', 'agents', 'skills', 'templates', 'hooks'
foreach ($dir in $dirs) { [void][System.IO.Directory]::CreateDirectory((Join-Path $dst ".claude\$dir")) }
Copy-Files @($dirs | ForEach-Object { ".claude/$_"; ".claude/$_" })

foreach ($p in $packs) {
  Copy-Files "optional/packs/$p/skills", '.claude/skills', "optional/packs/$p/pack.json", ".claude/packs/$p.json"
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

Copy-Files @('validate-harness.mjs', 'validate-task.mjs', 'incident.mjs', 'task-diff.mjs', 'gate.mjs' | ForEach-Object { "scripts/$_"; "scripts/$_" })

# Project-owned files: never overwritten unless -Force.
$owned = @(
  @{ From = '.claude/templates/settings.harness.json'; To = '.claude/settings.json' },
  @{ From = 'AGENTS.md'; To = 'AGENTS.md' }
)
foreach ($f in $owned) {
  $to = Join-Path $dst $f.To
  if ($Force -or -not (Test-Path -LiteralPath $to)) { Copy-Files $f.From, $f.To }
  else { Write-Host "kept     $($f.To) (exists; use -Force to overwrite)" }
}

# CLAUDE.md: constitution part only; the project section starts empty.
$claudeTo = Join-Path $dst 'CLAUDE.md'
if ($Force -or -not (Test-Path -LiteralPath $claudeTo)) {
  $text = Get-Content -LiteralPath (Join-Path $src 'CLAUDE.md') -Raw -Encoding utf8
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
  $tmp = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllText($tmp, $head + $project + [Environment]::NewLine, (New-Object System.Text.UTF8Encoding $false))
  Copy-Files $tmp, 'CLAUDE.md'
  Remove-Item -LiteralPath $tmp
}
else { Write-Host 'kept     CLAUDE.md (exists; rules still load from .claude/rules/)' }

foreach ($dir in '.specs\tasks', '.specs\docs', '.specs\logs') {
  [void][System.IO.Directory]::CreateDirectory((Join-Path $dst $dir))
}

$gi = Join-Path $dst '.gitignore'
$ignore = '.specs/logs/', 'prototypes/**/node_modules/', '.taste-skill/', '.env', '.env.*', '!.env.example', '.mcp.local.json', 'data/raw/', 'dados/', '*.parquet', '*.pkl', '*.joblib', '*.pbix'
if (-not (Test-Path -LiteralPath $gi)) {
  # New file: no BOM, and the line endings of the project.
  $tmp = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllLines($tmp, [string[]]$ignore, (New-Object System.Text.UTF8Encoding $false))
  Copy-Files $tmp, '.gitignore'
  Remove-Item -LiteralPath $tmp
}
$current = @(Get-Content -LiteralPath $gi)
# A last line without a newline would be glued to the first one added.
if ((Get-Content -LiteralPath $gi -Raw) -match '[^\n]\z') { Add-Content -LiteralPath $gi -Value '' -Encoding utf8 }
foreach ($line in $ignore) { if ($current -notcontains $line) { Add-Content -LiteralPath $gi -Value $line -Encoding utf8 } }

Write-Host "Harness installed in $dst"
Write-Host 'Next: open the project in Claude Code and write what you want. Existing code is mapped on the first task, without questions.'
