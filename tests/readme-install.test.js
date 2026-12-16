const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const readme = fs.readFileSync(path.resolve(__dirname, '..', 'README.md'), 'utf8');
const section = heading => {
  const lines = readme.slice(readme.indexOf(heading)).split('\n');
  let fenced = false;
  const end = lines.findIndex((line, i) => {
    if (line.trimStart().startsWith('```')) fenced = !fenced;
    return i > 0 && !fenced && /^#{1,3} /.test(line);
  });
  return lines.slice(0, end < 0 ? undefined : end).join('\n');
};

test('the install section opens with the steps a newcomer takes, in order', () => {
  const quick = section('### Quick start');
  const steps = ['git clone https://github.com/xoolix/flowkit', 'flowkit init', '"regress"', '/hooks', '~/.claude/CLAUDE.md'];
  const at = steps.map(step => quick.indexOf(step));
  at.forEach((i, n) => assert.ok(i >= 0, steps[n]));
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in order');
  assert.match(quick, /github\.com\/Gentleman-Programming\/engram/);
});

test('the global pointer is given as text to paste, the same for both runtimes', () => {
  const pointer = section('### The global pointer');
  assert.match(pointer, /~\/\.claude\/CLAUDE\.md/);
  assert.match(pointer, /~\/\.codex\/AGENTS\.md/);
  assert.match(pointer, /```markdown[\s\S]*If `\.flowkit\/` exists[\s\S]*flowkit verify[\s\S]*```/);
});

test('upgrading is one pull and one init per checkout; worktrees follow through their links', () => {
  const upgrade = section('### Upgrade');
  assert.match(upgrade, /git -C ~\/flowkit pull/);
  assert.match(upgrade, /flowkit init/);
  assert.match(upgrade, /worktree/i);
  assert.match(upgrade, /new session/i);
});
