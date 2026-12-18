const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');

test('no-comments ships as a core skill adapted from pstack, with its MIT licence and its Comment Sicko brief', () => {
  const skill = JSON.parse(read('skills.json')).skills.find(s => s.name === 'no-comments');
  assert.ok(skill, 'declared in skills.json');
  assert.equal(skill.role, 'core');
  assert.equal(skill.origin, 'cursor/plugins');
  assert.match(skill.version, /adapted/);
  assert.match(read(skill.license), /MIT License[\s\S]*Lauren Tan/);

  const text = read('skills/no-comments/SKILL.md');
  assert.match(text, /^name: no-comments$/m);
  assert.doesNotMatch(text, /disable-model-invocation/, 'the flow invokes it, so the model must be able to');
  assert.match(text, /\]\(comment-sicko\.md\)/, 'links the brief it hands the subagent');
  assert.match(text, /pstack/);
  assert.match(read('skills/no-comments/comment-sicko.md'), /MUST KILL/);

  assert.doesNotMatch(
    text,
    /A keep survives only with proof it is about something we cannot change/,
    'that proof is owed only by the external-behaviour keep; public API docs and licence headers keep without it',
  );
  assert.match(text, /external-behaviour keep survives only with proof/);
  assert.doesNotMatch(
    text,
    /Leave keeps about things we cannot change/,
    'constraint handling spares every keep',
  );
  assert.match(text, /Leave every keep on the brief's list/);
  assert.match(text, /project's own comment rules/, 'the subagent gets the rules the parent loaded');
  assert.match(read('skills/no-comments/comment-sicko.md'), /`prettier-ignore`, in any comment syntax/);
  const cursorOrPstackOnly = /subagent_type|poteto-mode|`\/architect`|`\/why`|\*\*why\*\* skill|principle-/;
  for (const file of ['skills/no-comments/SKILL.md', 'skills/no-comments/comment-sicko.md'])
    assert.doesNotMatch(read(file), cursorOrPstackOnly, file);
});

test('init installs no-comments and its brief for Claude Code and Codex', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-nc-')));
  try {
    spawnSync('git', ['init', '-q'], {cwd: root});
    assert.equal(spawnSync(process.execPath, [cli, 'init'], {cwd: root, env}).status, 0);
    for (const dir of ['.claude/skills', '.agents/skills'])
      for (const file of ['SKILL.md', 'comment-sicko.md'])
        assert.ok(fs.existsSync(path.join(root, dir, 'no-comments', file)), `${dir}/no-comments/${file}`);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('the flow runs no-comments after implementing and before verify, and the conventions follow its rule', () => {
  const flow = read('skills/flow/SKILL.md');
  const at = flow.indexOf('`no-comments`');
  assert.ok(at > flow.indexOf('## 3. Implement'), 'named in Implement');
  assert.ok(at < flow.indexOf('## 4. Verify'), 'before Verify');

  assert.match(read('skills/lean-code/SKILL.md'), /`no-comments`/);
  const agents = read('AGENTS.md');
  assert.doesNotMatch(agents, /Comments explain \*\*why\*\*/);
  assert.match(agents, /`no-comments`/);
});
