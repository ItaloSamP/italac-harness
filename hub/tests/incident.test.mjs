import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { repo, tempDir } from './tracker-helpers.mjs';

describe('scripts/incident.mjs add', () => {
  it('suggests open keys that look like a new one, so a recurrence is not logged under another name', () => {
    const root = tempDir();
    const run = (...args) => spawnSync(process.execPath, [join(repo, 'scripts', 'incident.mjs'), ...args, '--root', root], { encoding: 'utf8' }).stdout;
    const add = (key) => run('add', '--key', key, '--layer', 'tool', '--what', 'x');
    add('card-status-not-tracked');
    add('sync-line-ending-noise');
    add('cards-status-stale');
    run('fix', '--key', 'cards-status-stale', '--fix', 'y');

    const out = add('card-not-tracked');
    assert.match(out, /similar open keys: card-status-not-tracked\b/);
    assert.ok(!out.includes('sync-line-ending-noise'), 'nothing in common');
    assert.ok(!out.includes('cards-status-stale'), 'closed');
    assert.doesNotMatch(add('installer-without-backup'), /similar/);
    assert.doesNotMatch(add('card-not-tracked'), /similar/, 'the key was reused on purpose');
  });
});
