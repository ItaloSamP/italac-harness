#!/usr/bin/env node
// Tells the local Harness Hub when an agent is dispatched, starts and finishes, or when its dispatch fails or is denied,
// and which tool an agent or the session has just used.
// NOT enabled by default: it runs only when settings.json lists it (see .specs/docs/spec-hub-self-tracking.md).
//
// Sends only structured fields: event, agent name, agent id, dispatch id (the tool use id), a hash of the session
// id, the project folder, card ids found in the brief, and from the handoff block its STATUS, the paths under FILES
// and the agent names under NEEDS. Of a tool use: the tool name and, for a file tool, the file path relative to the
// project (outside it, or the name of a secret: dropped); of a dispatch that started, also the id of its agent.
// Five short texts go too, accepted by the user on 2026-12-29: the title of a dispatch (its description) and its goal
// (the GOAL line only), the description of a terminal command (never the command), and from the handoff its SUMMARY
// and USER-DECISION. Each is cut, and what looks like a key, password, e-mail or absolute path is hidden before it leaves.
// Never sends any other free text: no rest of the brief, reply, evidence, error, denial reason, command, other tool
// input, tool output or file contents. The hub keeps the texts on this machine for 30 days.
// Localhost only, with the token the hub keeps in the user's home. Always exits 0 and prints nothing; hub down means one line in a local spool file
// (a tool use is not kept).
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

const TIMEOUT_MS = 300;
const MAX_SPOOL_BYTES = 512 * 1024;
const TAIL_BYTES = 256 * 1024;
const STATUSES = ['DONE_WITH_CONCERNS', 'NEEDS_HELP', 'BLOCKED', 'DONE'];

const FILE_TOOLS = { Read: 'file_path', Edit: 'file_path', MultiEdit: 'file_path', Write: 'file_path', NotebookEdit: 'notebook_path' };
const TITLE_CHARS = 80;
const GOAL_CHARS = 240;
const REPORT_CHARS = 300;
const MAX_RAW_TEXT = 4000;
const TEXT_TTL_MS = 30 * 24 * 3600_000;
const TEXT_FIELDS = ['title', 'goal', 'summary', 'userDecision'];
// Same as in hub/lib/runner.mjs and hub/lib/tracker.mjs: this file runs alone in other projects. The hub hides them again.
const PRIVATE_PATTERNS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:gh[posru]_|github_pat_)\w{20,}/g,
  /\b(?:AIza[\w-]{30,}|xox[abposr]-[\w-]{10,}|AKIA[0-9A-Z]{16})/g,
  /\b(Bearer\s+)[\w.~+/=-]{8,}/gi,
  /(:\/\/[^/\s:@]{1,80}:)[^/\s@]+(?=@)/g,
  /([\w.-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|credential)[\w.-]{0,40}\\{0,7}["']?\s{0,3}[:=]\s{0,3})(?:"[^"\n]*"?|'[^'\n]*'?|[^\s,;]+)/gi,
  /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g, // CPF
  /\beyJ[\w-]{8,}(?:\.[\w-]+)*/g,
  /\b(?:sk|pk|rk|hf|npm|glpat|sbp)[-_](?=[\w-]{0,80}\d)[\w-]{16,}/g,
  /\b(whsec_)[\w+/=-]{8,}/g,
  /\bSG\.[\w-]{10,}\.[\w-]{10,}/g, // SendGrid
  /\b(?:bot)?\d{6,12}:[\w-]{30,}/g, // Telegram
  /\b(?:hooks\.slack(?:-gov)?\.com|discord(?:app)?\.com\/api\/webhooks|[\w.-]{0,60}webhook\.office\.com)\/\S+/gi,
  /([?&;#][\w.-]{0,40}(?:sig|signature|token|key|secret|credential|password|pass|auth|code|hmac|hash)[\w.-]{0,20}=)[^\s&#"'<>]+/gi, // signed address
  /\b((?:[Bb]asic|BASIC)\s{1,3})(?=[A-Za-z0-9+/]{0,200}(?:[\d=+/]|[a-z][A-Z]))[A-Za-z0-9+/=]{6,}/g,
  /(--?(?:password|passwd|pass|pwd|token|secret|api-?key)[ =]\s{0,3})(?:"[^"\n]*"?|'[^'\n]*'?|\S+)/gi,
  /(\b(?:mysql\w*|mariadb[\w-]*|sshpass|mongo\w*|docker login)\b[^\n]{0,200}?\s-p\s?)(?:"[^"\n]*"?|'[^'\n]*'?|\S+)/gi,
  /(\b(?:redis-cli\b[^\n]{0,200}?\s-a|curl\b[^\n]{0,200}?\s-u)\s?)(?:"[^"\n]*"?|'[^'\n]*'?|\S+)/gi,
  /([\w.-]{0,40}pass(?:phrase|code|word|wd)?\w{0,20}\s?=\s?|\bpass(?:phrase|code)?\s?:\s?(?!\d{1,4}\b))(?:"[^"\n]*"?|'[^'\n]*'?|[^\s,;]+)/gi,
  // A password said in a sentence may have several words: hidden up to the end of the clause.
  /(\b(?:senhas?|segredos?|password|passphrase|passcode)\b[^\n.;:=]{0,60}?(?:\s{0,3}[:=]\s{1,3}|\s(?:é|eh|is|era|was|será|foi|para|to)\s{1,3}))[^\n]+?(?=[.;,](?:\s|$)|\n|$)/gi,
  /((?:senhas?|segredos?|chaves?|credencia(?:l|is))\s{0,3}[:=]\s{0,3})[^\s,;]+/gi,
  /(\b(?:chave|passwd|pwd|secret|token|api[ _-]?key|credential|credencial)\b[^\n.;:=]{0,60}?\s(?:é|eh|is|era|was|será)\s{1,3})[^\s,;]{3,}/gi,
  /(\b(?:senha|segredo|password|passwd|pwd|secret|token|api[ _-]?key|credential|credencial)\s{1,3}(?=\S{0,200}\d))[^\s,;]{3,}/gi,
  /(\b(?:senha|segredo|password|passphrase|passcode)\b[^\n.;]{0,60}?\s)(?!task-|@)(?=\S{0,200}[A-Za-z])(?=\S{0,200}(?:\d|[@#$%!&*]\w))\S{5,}/gi,
  /\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, // session ids, and keys of the same form
  /[\w.+-]{1,64}@(?:[\w-]{1,63}\.){1,5}[A-Za-z]{2,}/g, // e-mail
  /\b[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-?\d{2}\b/gi, // CNPJ, with letters too
  /(\b(?:ag[êe]ncia|ag|conta(?:\s(?:corrente|poupan[çc]a|banc[áa]ria))?|c\/c|cc|account|pix)\b\.?\s{0,3}(?:n[o.]{0,2}\s{1,3}|[:=-]\s{0,3}|é\s{1,3})?)(?:\d[\d.-]{2,}[\dX]|\d+-[\dX])(?![\w])/gi, // bank branch and account
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,}/g, // IBAN
  /(?<!\d)(?:\d{10}(?!\d)|\d(?:[ .-]?\d){10,})/g, // CPF, CNPJ, card and phone numbers without their usual marks
  /(?:\+\d{1,3}[ .-]?)?\(\d{2,3}\)\s{0,2}\d{4,5}[ .-]?\d{4}\b/g, // phone
  /\+\d(?:[ .-]?\d){7,14}/g,
  /(?<!\d)(?:\d{2}[ .-])?(?:9\d{4}-\d{4}|(?<=\d{2}[ .-])\d{4}-\d{4})(?!\d)/g,
  /\bfile:\/\/\S+/gi,
  /(?<![A-Za-z0-9])[A-Za-z]:[\\/](?:[^\s"'<>|`]| (?=[^\s"'<>|`]*[\\/]))*/g, // C:\x y\z
  /(?<![\\\w])\\\\[^\s"'<>|`]+/g, // \\server\share
  /((?:^|[\s"'`(=:,;[<>|]))(?:~\/|\/(?:home|Users|root|tmp|etc|var|opt|usr|mnt)\b|\/(?!api\/)[\w.@+-]+\/)[^\s"'<>|`)]*/g, // /home/x, but not the route /api/x
];
// The files the settings forbid reading, and other usual names of keys and passwords. Not even the name goes.
const SECRET_RE = /(^|\/)(\.env[^/]*|\.mcp\.local\.json|\.npmrc|\.netrc|\.pgpass|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)[^/]*|[^/]*\.(env|pem|key|pfx|p12|jks|kdbx)|[^/]*(credential|secret|password)[^/]*|[^/]*token[^/.]*(\.(txt|json))?|\.ssh|\.aws|data\/raw|dados)(\/|$)/i;

/** The file a tool touched, relative to the project; null when there is none to tell. */
export function toolPath(input, root) {
  const file = Object.hasOwn(FILE_TOOLS, input.tool_name) ? input.tool_input?.[FILE_TOOLS[input.tool_name]] : null;
  if (typeof file !== 'string' || !isAbsolute(file) || !isAbsolute(root)) return null;
  const path = relative(root, file).replaceAll('\\', '/');
  if (!path || path.length > 300 || /^\.\.(\/|$)/.test(path) || isAbsolute(path) || /[\0-\x1f\x7f]/.test(path)) return null;
  return SECRET_RE.test(path) ? null : path;
}

/** One short line of free text, without control characters and with what looks private hidden. */
export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  // One form for each letter first: a full-width key is still a key. Some letters grow, so it is cut before and after.
  let text = value.slice(0, MAX_RAW_TEXT + 1).normalize('NFKC').replace(/[\p{Cf}\p{Cs}]/gu, '').replace(/[^\P{Cc}\n]/gu, ' ');
  if (text.length > MAX_RAW_TEXT || value.length > MAX_RAW_TEXT) text = text.slice(0, MAX_RAW_TEXT).replace(/\S*$/, ''); // never half a key
  for (const pattern of PRIVATE_PATTERNS) text = text.replace(pattern, (_, kept) => `${typeof kept === 'string' ? kept : ''}[REDACTED]`);
  text = text.replace(/[A-Za-z0-9_+=]{24,}/g, (run) => (/\d/.test(run) && /[A-Za-z]/.test(run) ? '[REDACTED]' : run)); // looks like a key
  return [...text.replace(/\s+/g, ' ').trim()].slice(0, max).join('');
}

const BRIEF_LABEL_RE = /[\s*_#(-]{1,8}(?:context|contexto|scope|escopo|out of scope|fora de escopo|done when|pronto quando|return|retorno|rules|regras|approval|constraints|files|notes|background|method|output|proof|read-only)[*_]{0,2}\s{0,3}:.*$/i;
const CAPITALS_LABEL_RE = /\s[A-Z][A-Z -]{2,}:.*$/;

/** The GOAL line of a brief and nothing after it, even when the whole brief is one line. */
export function goalOf(prompt) {
  const line = (/^[ \t]*GOAL:(.*)$/m.exec(typeof prompt === 'string' ? prompt : '')?.[1] ?? '').slice(0, MAX_RAW_TEXT);
  return cleanText(line.replace(BRIEF_LABEL_RE, '').replace(CAPITALS_LABEL_RE, ''), GOAL_CHARS);
}

export function findTaskIds(text) {
  return [...new Set(String(text ?? '').match(/\btask-[a-z0-9][a-z0-9-]{2,110}/g) ?? [])].slice(0, 5);
}

// A line that opens another field, however it is written: any case, indented, in a list, bold, as a heading, or alone in its line.
const HANDOFF_LABEL = '[ \\t]*(?:[-*+>]|\\d{1,2}[.)]|#{1,6})?[ \\t]*(?:\\*\\*|__|`)?(?:status|summary|evidence|files|decisions|concerns|needs|user-decision|integration)(?:\\*\\*|__|`)?[ \\t]*(?::|$)';
const HANDOFF_LABEL_RE = new RegExp(`\\n${HANDOFF_LABEL}`, 'im');

/** The "## Handoff" block as a function from field name to text; null when there is none. */
function handoffFields(text) {
  const block = String(text ?? '').replace(/\r\n?/g, '\n').split(/^## Handoff[ \t]*$/m).pop();
  if (!/^STATUS:/m.test(block)) return null;
  const field = (name) => (block.match(new RegExp(`^${name}:[ \\t]*([\\s\\S]*?)(?=^[A-Z][A-Z-]+:|$(?![\\s\\S]))`, 'm')) || [])[1]?.trim() ?? '';
  return { block, field };
}

/** What the agent says it did and what it asks the user, first paragraph of each. */
export function handoffTexts(text) {
  const { field = () => '' } = handoffFields(text) ?? {};
  const first = (name) => {
    const own = field(name).split(/\n(?:[ \t]*\n|[ \t]*(?:```|#))/)[0].split(HANDOFF_LABEL_RE)[0];
    return cleanText(own.replace(/\s(?:STATUS|SUMMARY|EVIDENCE|FILES|DECISIONS|CONCERNS|NEEDS|USER-DECISION|INTEGRATION):[^]*$/, ''), REPORT_CHARS);
  };
  const summary = first('SUMMARY');
  const userDecision = first('USER-DECISION');
  return { ...(summary && { summary }), ...(userDecision && !/^[-(]?(none|nenhuma?|n\/a|-)\b\W*$|^\W*$/i.test(userDecision) && { userDecision }) };
}

/** Reads the "## Handoff" block; returns only the structured fields that are sent. */
export function parseHandoff(text) {
  const fields = handoffFields(text);
  if (!fields) return { status: 'UNKNOWN', files: [], needs: [] };
  const { block, field } = fields;
  const status = STATUSES.find((s) => field('STATUS').startsWith(s)) ?? 'UNKNOWN';
  const files = field('FILES')
    .split(/[\n,;]+/)
    .map((f) => f.replace(/^[\s*-]+/, '').replace(/`/g, '').replace(/\s+\(.*$|\s+[—–-]\s.*$|\s+[+-]\d.*$/, '').trim())
    .filter((f) => f.length <= 300 && /^[\w@~()[\]{}+*.\\/:-]+$/.test(f) && /[./\\]/.test(f)); // a path, not a sentence or NAME=value
  const needs = [...block.matchAll(/^NEEDS:[^\n@]*(@[a-z][a-z-]+)/gm)].map((m) => m[1]);
  return { status, files: [...new Set(files)].slice(0, 50), needs: [...new Set(needs)].slice(0, 5) };
}

/** The last handoff the agent itself wrote, for agents whose report is a tool call. A block in its brief or in a tool result is not its word. */
function handoffFromTranscript(path) {
  if (typeof path !== 'string' || !path.endsWith('.jsonl') || !existsSync(path)) return '';
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    for (const line of buffer.toString('utf8').split('\n').reverse()) {
      if (!line.includes('## Handoff')) continue;
      try {
        const { role, content } = JSON.parse(line)?.message ?? {};
        for (const part of role === 'assistant' && Array.isArray(content) ? content : []) {
          const report = part?.type === 'tool_use' && part.name === 'SubagentHandback' ? part.input?.message : null;
          const text = part?.type === 'text' ? part.text : report;
          if (typeof text === 'string' && /^## Handoff/m.test(text)) return text;
        }
      } catch {
        // first line of the tail is usually cut
      }
    }
  } finally {
    closeSync(fd);
  }
  return '';
}

/** Which agent a dispatch became: only the answer of the Agent tool says it, the start of the agent does not. */
function launchedBy(input) {
  const ids = { agent: input.tool_input?.subagent_type, dispatchId: input.tool_use_id, agentId: input.tool_response?.agentId };
  return ['Task', 'Agent'].includes(input.tool_name) && Object.values(ids).every((v) => typeof v === 'string' && /^@?[\w.:-]{1,80}$/.test(v)) ? ids : null;
}

export function buildEvent(input, env = process.env) {
  const base = {
    session: createHash('sha256').update(String(input.session_id ?? '')).digest('hex').slice(0, 12),
    root: env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd(),
  };
  const agentName = (v) => (typeof v === 'string' && /^@?[a-z0-9][a-z0-9-]*$/.test(v) ? v : null);
  if (['PreToolUse', 'PostToolUseFailure', 'PermissionDenied'].includes(input.hook_event_name) && ['Task', 'Agent'].includes(input.tool_name)) {
    const agent = agentName(input.tool_input?.subagent_type);
    if (!agent) return null;
    const id = typeof input.tool_use_id === 'string' && /^[\w.:-]{1,80}$/.test(input.tool_use_id) ? input.tool_use_id : '';
    // A dispatch that will not start: only the id goes, never the error or the reason.
    if (input.hook_event_name !== 'PreToolUse') return id ? { ...base, event: 'dispatch_failed', agent, dispatchId: id } : null;
    const title = cleanText(input.tool_input?.description, TITLE_CHARS);
    const goal = goalOf(input.tool_input?.prompt);
    return { ...base, event: 'dispatch', agent, ...(id && { dispatchId: id }), ...(title && { title }), ...(goal && { goal }), taskIds: findTaskIds(`${input.tool_input?.description ?? ''}\n${input.tool_input?.prompt ?? ''}`) };
  }
  if (input.hook_event_name === 'PostToolUse') {
    if (typeof input.tool_name !== 'string' || !/^[A-Za-z][\w.-]{0,119}$/.test(input.tool_name)) return null;
    const path = toolPath(input, base.root);
    const agent = input.agent_id ? agentName(input.agent_type) : null; // without an id it is the main session
    const note = ['Bash', 'PowerShell'].includes(input.tool_name) ? cleanText(input.tool_input?.description, TITLE_CHARS) : '';
    const launched = launchedBy(input);
    return { ...base, event: 'tool', tool: input.tool_name, ...(path && { path }), ...(note && { note }), ...(launched && { launched }), ...(agent && { agent }), ...(input.agent_id && { agentId: String(input.agent_id).slice(0, 80) }) };
  }
  if (input.hook_event_name === 'SubagentStart') {
    const agent = agentName(input.agent_type);
    return agent && { ...base, event: 'start', agent, agentId: String(input.agent_id ?? '').slice(0, 80) };
  }
  if (input.hook_event_name === 'SubagentStop') {
    const agent = agentName(input.agent_type);
    if (!agent) return null;
    let text = input.last_assistant_message;
    if (parseHandoff(text).status === 'UNKNOWN') text = handoffFromTranscript(input.agent_transcript_path);
    return { ...base, event: 'finish', agent, agentId: String(input.agent_id ?? '').slice(0, 80), ...parseHandoff(text), ...handoffTexts(text) };
  }
  return null;
}

/** Same path as in hub/lib/agent-token.mjs. */
function readToken() {
  try {
    const token = readFileSync(process.env.HARNESS_HUB_TOKEN_FILE || join(homedir(), '.harness-hub', 'agent-token'), 'utf8').trim();
    return /^[0-9a-f]{64}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

function send(event, port) {
  const token = readToken();
  if (!token) return false;
  return new Promise((done) => {
    const body = JSON.stringify(event);
    const req = request(
      { host: '127.0.0.1', port, path: '/api/agent-events', method: 'POST', timeout: TIMEOUT_MS, headers: { 'Content-Type': 'application/json', 'X-Hub-Token': token, 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        res.resume();
        // 4xx: the hub answered and refused (unknown project); keeping it would not help
        done(res.statusCode < 500 && res.statusCode !== 401);
      },
    );
    const timer = setTimeout(() => req.destroy(), TIMEOUT_MS);
    req.on('close', () => { clearTimeout(timer); done(false); });
    req.on('error', () => done(false));
    req.end(body);
  });
}

/** Are the logs of this project kept out of git? Read from its own .gitignore; in doubt, no. */
function logsIgnored(root) {
  let lines;
  try {
    lines = readFileSync(join(root, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  } catch {
    return false;
  }
  // A line that takes something back into git: harmless only when it is the plain name of some other file.
  if (lines.some((l) => l.startsWith('!') && (!/^![\w.-]+$/.test(l) || /^!(\.specs|logs|hub|tracker-state\.json|agent-spool\.jsonl)$/i.test(l)))) return false;
  return lines.some((l) => ['.specs', '.specs/logs', '.specs/logs/hub'].includes(l.replace(/^\//, '').replace(/\/\*{0,2}$/, '')));
}

/** With the hub closed for long nobody else would drop them. The oldest line is the first one. */
function dropOldLines(file) {
  if (!existsSync(file)) return;
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const isOld = (line) => {
    try {
      return !(Date.now() - Date.parse(JSON.parse(line).ts) < TEXT_TTL_MS);
    } catch {
      return true; // torn: the hub would drop it too
    }
  };
  if (!lines.length || !isOld(lines[0])) return;
  writeFileSync(`${file}.${process.pid}`, lines.filter((l) => !isOld(l)).map((l) => `${l}\n`).join(''), 'utf8');
  renameSync(`${file}.${process.pid}`, file);
}

function spool(event) {
  // Only in projects that already keep cards; never create folders in someone else's repository.
  if (!existsSync(join(event.root, '.specs', 'tasks'))) return;
  const dir = join(event.root, '.specs', 'logs', 'hub');
  const file = join(dir, 'agent-spool.jsonl');
  // A repository could ship these as links to make the hook write somewhere else.
  const isLink = (p) => lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink();
  if ([join(event.root, '.specs'), join(event.root, '.specs', 'logs'), dir, file].some(isLink)) return;
  mkdirSync(dir, { recursive: true });
  dropOldLines(file);
  if (existsSync(file) && statSync(file).size > MAX_SPOOL_BYTES) return;
  const kept = logsIgnored(event.root) ? event : Object.fromEntries(Object.entries(event).filter(([k]) => !TEXT_FIELDS.includes(k)));
  appendFileSync(file, `${JSON.stringify({ ...kept, ts: new Date().toISOString() })}\n`, 'utf8');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const event = buildEvent(JSON.parse(readFileSync(0, 'utf8')));
    const port = Number(process.env.HARNESS_HUB_PORT) || 7331;
    if (event && !(await send(event, port)) && event.event !== 'tool') spool(event);
  } catch {
    // a tracking problem must never reach the session
  }
  process.exit(0);
}
