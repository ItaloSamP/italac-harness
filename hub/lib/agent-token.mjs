// Token that lets the session hook report agent events. It lives in the user's home, outside every project,
// so it can never be committed, and no route of the hub returns it.
// Zero dependencies — Node.js v24 native ESM.

import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

const TOKEN_RE = /^[0-9a-f]{64}$/;

/** Same path as in .claude/hooks/hub-events.mjs, which cannot import this file: projects receive only the hook. */
export const agentTokenPath = () => process.env.HARNESS_HUB_TOKEN_FILE || join(homedir(), '.harness-hub', 'agent-token');

function read(path) {
  try {
    if (!lstatSync(path).isFile()) return null;
    const token = readFileSync(path, 'utf8').trim();
    return TOKEN_RE.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** The stored token, created on the first start and kept across restarts. Null when the home cannot be written: events then wait in the spool. */
export function loadAgentToken(path = agentTokenPath()) {
  const existing = read(path);
  if (existing) return existing;
  const token = randomBytes(32).toString('hex');
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, token, { mode: 0o600, flag: 'wx' });
    renameSync(tmp, path);
    return token;
  } catch {
    return null;
  }
}
