#!/usr/bin/env node
// Structural validator for the agent harness. Exit code 1 on any error.
// Usage: node scripts/validate-harness.mjs [--root <path>]
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Ceilings for what every session pays before any work starts. Raising one is a deliberate edit here.
const MAX_ALWAYS_BYTES = 33500; // CLAUDE.md constitution (up to "# Project") + every .claude/rules/*.md
const MAX_DESC_CHARS = 19700; // core agent + skill descriptions (installed packs add their declared descBudget)

const argRoot = process.argv.indexOf('--root');
const root = resolve(
  argRoot > -1 ? process.argv[argRoot + 1] : join(dirname(fileURLToPath(import.meta.url)), '..'),
);
const claude = join(root, '.claude');
const errors = [];
const warnings = [];
const err = (file, msg) => errors.push(`${file} — ${msg}`);
const warn = (file, msg) => warnings.push(`${file} — ${msg}`);
const rel = (p) => p.slice(root.length + 1).replace(/\\/g, '/');
const read = (p) => readFileSync(p, 'utf8');

function frontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const out = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return out;
}

// ---- agents -----------------------------------------------------------------
const agentsDir = join(claude, 'agents');
const agents = new Set();
let budget = 0;
for (const file of existsSync(agentsDir) ? readdirSync(agentsDir) : []) {
  if (!file.endsWith('.md')) continue;
  const path = join(agentsDir, file);
  const text = read(path);
  const fm = frontmatter(text);
  const expected = file.replace(/\.md$/, '');
  agents.add(expected);
  if (!fm) { err(rel(path), 'missing frontmatter'); continue; }
  if (fm.name !== expected) err(rel(path), `name "${fm.name}" must match filename "${expected}"`);
  if (!fm.description || fm.description.length < 40) err(rel(path), 'description missing or too short to route on');
  if (!/Use (when|for|to|after|at)/i.test(fm.description || '')) warn(rel(path), 'description should say when to use the agent');
  if (!text.includes('## Handoff')) err(rel(path), 'missing "## Handoff" block');
  if (!text.includes('STATUS: DONE | DONE_WITH_CONCERNS | NEEDS_HELP | BLOCKED')) err(rel(path), 'handoff STATUS line is not the canonical vocabulary');
  if (!fm.tools) warn(rel(path), 'no tools field — agent inherits every tool');
  budget += (fm.description || '').length;
  if (!/^#+ .*Hard rules/im.test(text)) warn(rel(path), 'no "Hard rules" section');
}

// ---- skills -----------------------------------------------------------------
const skillsDir = join(claude, 'skills');
const skills = new Set();
for (const dir of existsSync(skillsDir) ? readdirSync(skillsDir) : []) {
  const path = join(skillsDir, dir, 'SKILL.md');
  if (!statSync(join(skillsDir, dir)).isDirectory()) continue;
  if (!existsSync(path)) { err(rel(join(skillsDir, dir)), 'missing SKILL.md'); continue; }
  skills.add(dir);
  const fm = frontmatter(read(path));
  if (!fm) { err(rel(path), 'missing frontmatter'); continue; }
  if (fm.name !== dir) err(rel(path), `name "${fm.name}" must match directory "${dir}"`);
  if (!('description' in fm)) err(rel(path), 'missing description');
  if (/(license|metadata|version|name):s/.test(fm.description || '')) err(rel(path), 'description swallowed another frontmatter key (a newline was lost) — fix: put each frontmatter key on its own line');
  const d = fm.description || '';
  budget += d.length;
  if (d.length > 1024) err(rel(path), `description is ${d.length} chars (max 1024)`);
  if (d.length > 40 && !/\b(use|trigger|call|invoke)\b/i.test(d)) warn(rel(path), 'description does not say when to use the skill');
}

// ---- skill descriptions must not route to skills that are not installed --------
// A description is read by the router in every session; "use X instead" for a missing X is a dead end.
for (const dir of skills) {
  const fm = frontmatter(read(join(skillsDir, dir, 'SKILL.md'))) || {};
  const d = fm.description || '';
  const named = new Set();
  for (const m of d.matchAll(/\b(?:use|prefer|see)\s+(?:the\s+)?`?([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`?/gi)) named.add(m[1]);
  for (const m of d.matchAll(/\((?:use|prefer)\s+([^)]+)\)/gi)) {
    for (const part of m[1].split(/,|\bor\b|\band\b/)) {
      const name = part.trim().replace(/\s+instead$/, '');
      if (/^[a-z][a-z0-9-]+$/.test(name) && name.includes('-')) named.add(name);
    }
  }
  for (const name of named) {
    if (!skills.has(name) && !agents.has(name)) err(rel(join(skillsDir, dir, 'SKILL.md')), `description routes to "${name}", which is not installed`);
  }
}

// ---- cross references in harness-owned files --------------------------------
const OWN_SKILLS = ['retro', 'design', 'kickoff', 'discovery', 'agent-creator', 'blueprint', 'build', 'audit', 'deliver', 'bugfix', 'hotfix', 'prototype', 'amplify', 'harness-check'];
const owned = [join(root, 'CLAUDE.md'), join(root, 'AGENTS.md')];
const rulesDir = join(claude, 'rules');
const rules = existsSync(rulesDir) ? readdirSync(rulesDir).filter((f) => f.endsWith('.md')) : [];
for (const f of rules) owned.push(join(rulesDir, f));
for (const a of agents) owned.push(join(agentsDir, `${a}.md`));
for (const s of OWN_SKILLS) if (skills.has(s)) owned.push(join(skillsDir, s, 'SKILL.md'));
else err('.claude/skills', `pipeline skill "${s}" is missing`);
// Vendored skills rewritten for this harness: they name our sections, agents and paths, so they are checked like our own.
const ADAPTED_SKILLS = ['test-runner', 'test-generator', 'security-checker', 'lessons-writer'];
for (const s of ADAPTED_SKILLS) if (skills.has(s)) owned.push(join(skillsDir, s, 'SKILL.md'));

// A back-ticked `## Heading` in an instruction must be a section that exists: a heading of a template, or one listed here.
// Extend only with headings that exist somewhere real: Handoff (every agent file), Lessons learned and Verification (project section of CLAUDE.md).
const KNOWN_HEADINGS = ['Handoff', 'Lessons learned', 'Verification'];
// Compared without case and without a trailing qualifier: "Slices (T3 only)" → "slices", "Status: PLANNING" → "status".
const title = (h) => h.replace(/\s*(\(.*\)|:.*)$/, '').trim().toLowerCase();
const headings = new Set(KNOWN_HEADINGS.map(title));
const templatesDir = join(claude, 'templates');
for (const f of existsSync(templatesDir) ? readdirSync(templatesDir).filter((x) => x.endsWith('.md')) : []) {
  for (const m of read(join(templatesDir, f)).matchAll(/^#{1,6} +(.+?)\s*$/gm)) headings.add(title(m[1]));
}

const AGENT_WORDS = new Set(['agent']); // placeholders used in prose
const BUILTIN_COMMANDS = new Set(['skill', 'code-review', 'clear', 'compact', 'help', 'init', 'mcp']);

for (const path of owned) {
  if (!existsSync(path)) { err(rel(path), 'file missing'); continue; }
  const text = read(path);
  const file = rel(path);

  for (const m of text.matchAll(/(?<![\w/.])@([a-z][a-z0-9-]+)(?![\w-]*\/)/g)) {
    const name = m[1];
    if (AGENT_WORDS.has(name) || agents.has(name)) continue;
    err(file, `references unknown agent @${name}`);
  }
  for (const m of text.matchAll(/`\/([a-z][a-z0-9-]+)(?=[`\s])/g)) {
    const name = m[1];
    if (skills.has(name) || BUILTIN_COMMANDS.has(name)) continue;
    err(file, `references unknown skill /${name}`);
  }
  for (const m of text.matchAll(/`(\.claude\/[^`\s]+)`/g)) {
    const p = m[1].replace(/[.,;:]+$/, '');
    if (/[<*{]/.test(p)) continue;
    if (!existsSync(join(root, p))) err(file, `references missing path ${p}`);
  }
  for (const m of text.matchAll(/`## ([^`\n]+)`/g)) {
    if (/[<{]/.test(m[1]) || headings.has(title(m[1]))) continue;
    err(file, `references unknown section "## ${m[1]}" — fix: name a heading of a file in .claude/templates/, or add a heading that really exists to KNOWN_HEADINGS in scripts/validate-harness.mjs`);
  }
}

// ---- rules index in CLAUDE.md ----------------------------------------------
const claudeMd = existsSync(join(root, 'CLAUDE.md')) ? read(join(root, 'CLAUDE.md')) : '';
for (const f of rules) if (!claudeMd.includes(f)) err('CLAUDE.md', `rules index does not list ${f}`);

// ---- roster in AGENTS.md ----------------------------------------------------
const agentsMd = existsSync(join(root, 'AGENTS.md')) ? read(join(root, 'AGENTS.md')) : '';
const rosterSection = (agentsMd.split(/^## Roster/m)[1] || '').split(/^## /m)[0];
const roster = new Set([...rosterSection.matchAll(/^\| `@([a-z0-9-]+)`/gm)].map((m) => m[1]));
for (const a of agents) if (!roster.has(a)) err('AGENTS.md', `roster is missing @${a}`);
for (const r of roster) if (!agents.has(r)) err('AGENTS.md', `roster lists @${r} but no agent file exists`);
for (const a of agents) if (!claudeMd.includes(`@${a}`)) warn('CLAUDE.md', `team line does not mention @${a}`);

// ---- installed optional packs (.claude/packs/*.json) ------------------------
const installedPacksDir = join(claude, 'packs');
let packDescAllowance = 0;
const installedPackNames = [];
if (existsSync(installedPacksDir)) {
  for (const file of readdirSync(installedPacksDir)) {
    if (!file.endsWith('.json')) continue;
    const p = join(installedPacksDir, file);
    const expected = file.replace(/\.json$/, '');
    try {
      const m = JSON.parse(read(p));
      if (m.name !== expected) err(rel(p), `pack name "${m.name}" must match filename "${expected}"`);
      if (!Number.isInteger(m.descBudget) || m.descBudget < 0) err(rel(p), 'descBudget must be a non-negative integer');
      else packDescAllowance += m.descBudget;
      if (!Array.isArray(m.skills) || !m.skills.length) err(rel(p), 'skills must be a non-empty array');
      else {
        for (const s of m.skills) {
          if (!skills.has(s)) err(rel(p), `lists skill "${s}" which is not installed in .claude/skills/`);
        }
      }
      installedPackNames.push(expected);
    } catch (e) {
      err(rel(p), `invalid JSON: ${e.message}`);
    }
  }
}

// ---- harness repo: validate optional/packs/* & optional/mcp/catalog.json ----
const optPacksDir = join(root, 'optional', 'packs');
let optPackCount = 0;
let optPackSkillCount = 0;
if (existsSync(optPacksDir)) {
  for (const packName of readdirSync(optPacksDir)) {
    const packDir = join(optPacksDir, packName);
    if (!statSync(packDir).isDirectory()) continue;
    optPackCount += 1;
    const manifestPath = join(packDir, 'pack.json');
    if (!existsSync(manifestPath)) { err(rel(packDir), 'missing pack.json'); continue; }
    let manifest;
    try { manifest = JSON.parse(read(manifestPath)); } catch (e) { err(rel(manifestPath), `invalid JSON: ${e.message}`); continue; }
    if (manifest.name !== packName) err(rel(manifestPath), `name "${manifest.name}" must match directory "${packName}"`);
    if (!Number.isInteger(manifest.descBudget) || manifest.descBudget < 0) err(rel(manifestPath), 'descBudget must be a non-negative integer');
    if (!Array.isArray(manifest.skills) || !manifest.skills.length) { err(rel(manifestPath), 'skills must be a non-empty array'); continue; }

    const packSkillsDir = join(packDir, 'skills');
    const foundDirs = new Set(
      existsSync(packSkillsDir)
        ? readdirSync(packSkillsDir).filter((d) => statSync(join(packSkillsDir, d)).isDirectory())
        : [],
    );
    const listedSet = new Set(manifest.skills);
    for (const s of listedSet) if (!foundDirs.has(s)) err(rel(manifestPath), `lists skill "${s}" missing under skills/`);
    for (const d of foundDirs) if (!listedSet.has(d)) err(rel(join(packSkillsDir, d)), 'skill directory is not listed in pack.json');

    let packBudget = 0;
    const validTargets = new Set([...skills, ...foundDirs, ...agents]);
    for (const dir of foundDirs) {
      const sp = join(packSkillsDir, dir, 'SKILL.md');
      if (!existsSync(sp)) { err(rel(join(packSkillsDir, dir)), 'missing SKILL.md'); continue; }
      optPackSkillCount += 1;
      const body = read(sp);
      const fm = frontmatter(body);
      if (!fm) { err(rel(sp), 'missing frontmatter'); continue; }
      if (fm.name !== dir) err(rel(sp), `name "${fm.name}" must match directory "${dir}"`);
      if (!('description' in fm)) err(rel(sp), 'missing description');
      if (/ (license|metadata|version|name):\s/.test(fm.description || '')) err(rel(sp), 'description swallowed another frontmatter key');
      const d = fm.description || '';
      packBudget += d.length;
      if (d.length > 1024) err(rel(sp), `description is ${d.length} chars (max 1024)`);
      if (d.length > 40 && !/\b(use|trigger|call|invoke)\b/i.test(d)) warn(rel(sp), 'description does not say when to use the skill');
      // Check dangling routes in pack skill description
      for (const m of d.matchAll(/\b(?:use|prefer|see)\s+(?:the\s+)?`?([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`?/gi)) {
        if (!validTargets.has(m[1])) err(rel(sp), `description routes to "${m[1]}", which is not in core or this pack`);
      }
      // Check relative links to references/ and templates/
      for (const m of body.matchAll(/\]\(((?:references|templates)\/[^)\s#]+)\)/g)) {
        const target = join(packSkillsDir, dir, m[1]);
        if (!existsSync(target)) err(rel(sp), `broken relative link "${m[1]}"`);
      }
    }
    if (Number.isInteger(manifest.descBudget) && packBudget > manifest.descBudget) {
      err(rel(manifestPath), `pack skill descriptions total ${packBudget} chars (exceeds descBudget ${manifest.descBudget})`);
    }
  }
}

const mcpCatalogPath = join(root, 'optional', 'mcp', 'catalog.json');
if (existsSync(mcpCatalogPath)) {
  try {
    const cat = JSON.parse(read(mcpCatalogPath));
    const ids = new Set();
    const secretRe = /(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sbp_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{16,}|:\/\/[^:/\s$]+:[^@\s$]+@)/i;
    for (const srv of Array.isArray(cat.servers) ? cat.servers : []) {
      if (!srv.id || ids.has(srv.id)) err(rel(mcpCatalogPath), `duplicate or missing server id "${srv.id}"`);
      ids.add(srv.id);
      if (secretRe.test(JSON.stringify(srv.config || {}))) err(rel(mcpCatalogPath), `server "${srv.id}" appears to contain a literal secret`);
    }
    for (const preset of Array.isArray(cat.presets) ? cat.presets : []) {
      for (const sid of Array.isArray(preset.servers) ? preset.servers : []) {
        if (!ids.has(sid)) err(rel(mcpCatalogPath), `preset "${preset.id}" references unknown server "${sid}"`);
      }
    }
  } catch (e) {
    err(rel(mcpCatalogPath), `invalid JSON: ${e.message}`);
  }
}

// ---- always-loaded budget ------------------------------------------------------
let alwaysBytes = Buffer.byteLength(claudeMd.split(/^# Project[ \t]*\r?$/m)[0]);
for (const f of rules) alwaysBytes += statSync(join(rulesDir, f)).size;
const maxDescChars = MAX_DESC_CHARS + packDescAllowance;
if (alwaysBytes > MAX_ALWAYS_BYTES) err('CLAUDE.md + .claude/rules', `always-loaded constitution+rules is ${alwaysBytes} B (max ${MAX_ALWAYS_BYTES}) — fix: cut text from a rule or the constitution, or raise MAX_ALWAYS_BYTES in scripts/validate-harness.mjs on purpose`);
if (budget > maxDescChars) err('.claude/agents + .claude/skills', `always-loaded descriptions total ${budget} chars (max ${maxDescChars}) — fix: shorten an agent or skill description, or raise MAX_DESC_CHARS in scripts/validate-harness.mjs on purpose`);

// ---- settings ---------------------------------------------------------------
const settingsFiles = [join(claude, 'settings.json'), join(claude, 'templates', 'settings.harness.json')].filter(existsSync);
for (const p of settingsFiles) {
  try { JSON.parse(read(p)); } catch (e) { err(rel(p), `invalid JSON: ${e.message}`); }
}
if (!settingsFiles.length) err('.claude', 'no settings.json and no templates/settings.harness.json');
if (!existsSync(join(claude, 'settings.json'))) {
  warn('.claude/settings.json', 'not active — copy .claude/templates/settings.harness.json to enable permissions and the SessionStart hook');
}

// Harness repo only: the active settings and the template that installs must grant the same permissions.
const activeSettings = join(claude, 'settings.json');
const templateSettings = join(claude, 'templates', 'settings.harness.json');
if (existsSync(join(root, 'install.ps1')) && existsSync(activeSettings) && existsSync(templateSettings)) {
  const permissions = (p) => {
    try { return JSON.parse(read(p)).permissions ?? {}; } catch { return {}; } // invalid JSON is reported above
  };
  const [active, template] = [permissions(activeSettings), permissions(templateSettings)];
  const list = (perms, kind) => (Array.isArray(perms[kind]) ? perms[kind].filter((x) => typeof x === 'string') : []);
  const normalise = (item) => item.replace(/(?::| )\*\)$/, ' *)');
  const diff = [];
  for (const kind of ['allow', 'ask', 'deny']) {
    const a = new Set(list(active, kind).map(normalise));
    const t = new Set(list(template, kind).map(normalise));
    for (const x of a) if (!t.has(x)) diff.push(`${kind} only in settings.json: ${x}`);
    for (const x of t) if (!a.has(x)) diff.push(`${kind} only in the template: ${x}`);
  }
  if (diff.length) warn('.claude/settings.json', `permissions differ from .claude/templates/settings.harness.json (${diff.join('; ')}) — fix: make both files grant the same permissions`);
  const all = ['allow', 'ask', 'deny'].flatMap((kind) => [...list(active, kind), ...list(template, kind)]);
  if (all.some((x) => x.endsWith(':*)')) && all.some((x) => x.endsWith(' *)'))) {
    warn('.claude/settings.json', 'two permission wildcard syntaxes in use (":*)" and " *)") — fix: verify which form the installed Claude Code honours and use it in both settings files');
  }
}

// ---- scripts the rules and skills call ---------------------------------------
for (const s of ['incident.mjs', 'validate-task.mjs', 'validate-harness.mjs', 'task-diff.mjs', 'gate.mjs']) {
  if (!existsSync(join(root, 'scripts', s))) err(`scripts/${s}`, 'script referenced by the harness is missing');
}

// ---- report -----------------------------------------------------------------
const packNote = optPackCount ? ` · optional packs: ${optPackCount} (${optPackSkillCount} skills)` : installedPackNames.length ? ` · packs: ${installedPackNames.join(',')}` : '';
console.log(`Harness: ${agents.size} agents · ${skills.size} skills · ${rules.length} rules${packNote} · always-loaded: constitution+rules ${alwaysBytes} B (≈${Math.round(alwaysBytes / 4)} tok, max ${MAX_ALWAYS_BYTES}) · descriptions ${budget} ch (≈${Math.round(budget / 4)} tok, max ${maxDescChars})`);
for (const w of warnings) console.log(`warn  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
console.log(`Validator: ${errors.length ? 'FAIL' : 'PASS'} (${errors.length} errors, ${warnings.length} warnings)`);
process.exit(errors.length ? 1 : 0);
