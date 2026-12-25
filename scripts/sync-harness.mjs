#!/usr/bin/env node
// Brings the harness-owned files of a project up to date, through the existing installer, and proves the result.
//   node scripts/sync-harness.mjs --target <dir> --check     report only, writes nothing
//   node scripts/sync-harness.mjs --target <dir>             sync, then validate in the target
// Exit codes: 0 in sync and validated (with --check: in sync) · 1 usage or installer error · 2 --check found drift
//             3 stopped before writing: conflict, unported fix, unknown pack or uncommitted harness files
//             4 synced but not proven (also while files removed from the harness are still in the project)
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import '../hub/lib/no-cwd-exec.mjs';
import { checkDrift, hasHarnessCopy, headCommit, linkedPaths, syncResultsPath, uncommittedOwned, unknownPacks } from '../hub/lib/drift.mjs';

const harnessRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const targetArg = argv[argv.indexOf('--target') + 1];
const checkOnly = argv.includes('--check');
const stop = (code, ...lines) => {
  for (const l of lines) console.error(l);
  process.exit(code);
};
const show = (list) => list.slice(0, 40).map((x) => `  ${x}`).join('\n') + (list.length > 40 ? `\n  ... +${list.length - 40}` : '');

if (!argv.includes('--target') || !targetArg || !existsSync(targetArg) || !statSync(targetArg).isDirectory()) {
  stop(1, 'usage: sync-harness.mjs --target <dir> [--check] — fix: pass an existing project folder');
}
const target = realpathSync(targetArg);
if (!hasHarnessCopy(target)) stop(1, `${target} has no installed harness copy — fix: install it first with install.ps1 / install.sh`);

// 1. Fixes made in the project and not ported would be lost.
const pending = spawnSync(process.execPath, [join(harnessRoot, 'scripts', 'incident.mjs'), 'pending-upstream', '--root', target], { encoding: 'utf8' });
if (pending.status !== 0 && !checkOnly) {
  stop(3, 'Stopped: fixes made in the project were not ported to the harness.', pending.stdout.trim() || pending.stderr.trim());
}

// 2. What differs, and in which direction.
const before = checkDrift(harnessRoot, target);
const of = (kind) => before.files.filter((f) => f.kind === kind).map((f) => f.path);
console.log(`Target: ${target}\nState: ${before.state} (${before.same} same, ${of('outdated').length} outdated, ${of('missing').length} missing, ${of('changed_in_target').length} changed in the project)`);
if (before.manual.length) console.log(`Kept by the installer, compare by hand: ${before.manual.join(', ')}`);
if (pending.status === 3) console.log(`Fixes not ported upstream:\n${pending.stdout.trim()}`);
if (of('outdated').length) console.log(`Harness is ahead:\n${show(of('outdated'))}`);
if (of('missing').length) console.log(`Missing in the project:\n${show(of('missing'))}`);
if (of('changed_in_target').length) console.log(`Changed in the project:\n${show(of('changed_in_target'))}`);
if (of('removed_upstream').length) console.log(`Removed from the harness, still in the project (sync never deletes, delete them there):\n${show(of('removed_upstream'))}`);
const packs = unknownPacks(harnessRoot, target);
if (packs.length) console.error(`Installed packs that this harness does not have (delete .claude/packs/<name>.json and the skills of the pack in the project): ${packs.join(', ')}`);
if (checkOnly) process.exit(before.state === 'in_sync' && !packs.length ? 0 : 2);
if (packs.length) stop(3, 'Stopped: the installer refuses these packs. Nothing was written.');
if (before.state === 'conflict') stop(3, 'Stopped: the files above were changed in the project. Port or discard them first. Nothing was written.');

// 3. Only committed harness files are distributed.
const dirty = uncommittedOwned(harnessRoot);
if (dirty.length) stop(3, `Stopped: harness files not committed yet:\n${show(dirty)}\nNothing was written.`);

const links = linkedPaths(harnessRoot, target);
if (links.length) stop(3, `Stopped: links in the project would send the copy elsewhere:\n${show(links)}\nNothing was written.`);

// 4. The existing installer does the copy.
const hash = (p) => createHash('sha1').update(readFileSync(p)).digest('hex');
function snapshot() {
  const out = new Map();
  const add = (rel) => {
    const abs = join(target, rel);
    if (!existsSync(abs)) return;
    if (statSync(abs).isFile()) out.set(rel, hash(abs));
    else for (const e of readdirSync(abs)) if (e !== 'logs' && e !== 'locks') add(`${rel}/${e}`);
  };
  for (const rel of ['CLAUDE.md', 'AGENTS.md', '.claude/settings.json', '.claude/settings.local.json', 'context', '.specs']) add(rel);
  return out;
}
const ignorePath = join(target, '.gitignore');
const ignoreLines = () => (existsSync(ignorePath) ? readFileSync(ignorePath, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).filter(Boolean) : []);
const owned = snapshot();
const ignoreBefore = ignoreLines();
const commit = headCommit(harnessRoot); // read before the copy: what is distributed is at least this

// The project may have changed while the checks above ran. There is no lock: do not sync while someone edits it.
if (checkDrift(harnessRoot, target).state === 'conflict') stop(3, 'Stopped: the project changed during the checks. Nothing was written.');
const install =
  process.platform === 'win32'
    ? spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(harnessRoot, 'install.ps1'), '-Target', target], { encoding: 'utf8' })
    : spawnSync('bash', [join(harnessRoot, 'install.sh'), target], { encoding: 'utf8' });
const record = (result) => {
  mkdirSync(dirname(syncResultsPath(harnessRoot)), { recursive: true });
  appendFileSync(syncResultsPath(harnessRoot), `${JSON.stringify({ target, commit, ...result, finishedAt: new Date().toISOString() })}\n`);
};
if (install.status !== 0) {
  record({ ok: false, state: checkDrift(harnessRoot, target).state, installerExit: install.status });
  stop(1, `Installer failed (exit ${install.status}).`, (install.stdout || '').trim(), (install.stderr || '').trim());
}

// 5. Proof.
const after = checkDrift(harnessRoot, target);
const touched = [...owned].filter(([rel, h]) => !existsSync(join(target, rel)) || hash(join(target, rel)) !== h).map(([rel]) => rel);
const ignoreAfter = ignoreLines();
if (ignoreBefore.some((l, i) => ignoreAfter[i] !== l)) touched.push('.gitignore');
const validator = spawnSync(process.execPath, ['scripts/validate-harness.mjs'], { cwd: target, encoding: 'utf8' });
const ok = after.state === 'in_sync' && validator.status === 0 && touched.length === 0;

const updated = before.files.length - of('removed_upstream').length;
record({ ok, state: after.state, validatorExit: validator.status, projectFilesTouched: touched, updated });

console.log(`Updated: ${updated} file(s)`);
const addedLines = ignoreAfter.slice(ignoreBefore.length);
if (addedLines.length) console.log(`.gitignore, lines added by the installer: ${addedLines.join(' ')}`);
console.log(`Validator in the target: exit ${validator.status}\n${validator.stdout.trim().split('\n').slice(validator.status === 0 ? -1 : -15).join('\n')}`);
if (touched.length) console.error(`Project-owned files changed during the sync (check them): ${touched.join(', ')}`);
if (after.state !== 'in_sync') console.error(`Still ${after.state} after the installer ran.${of('removed_upstream').length ? ' Delete the files removed from the harness (listed above), then sync again.' : ''}`);
console.log(ok ? 'Sync: PASS' : 'Sync: NOT PROVEN');
process.exit(ok ? 0 : 4);
