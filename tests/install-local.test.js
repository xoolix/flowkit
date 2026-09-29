const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

test('init --local leaves a shared repository exactly as the team has it', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-local-')));
  process.on('exit', () => fs.rmSync(root, {recursive: true, force: true}));
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  const run = (script, args, options = {}) =>
    spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8', env, ...options});
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'CLAUDE.md'), '# Team rules\n');
  fs.mkdirSync(path.join(root, '.claude'));
  fs.writeFileSync(path.join(root, '.claude/settings.json'), '{"permissions":{"allow":[]}}\n');
  git('add', '-A');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'team state');

  const first = run(cli, ['init', '--local']);
  assert.equal(first.status, 0, first.stderr);
  // Nothing for the team to see, review or accidentally commit.
  assert.equal(git('status', '--porcelain', '--untracked-files=all').stdout, '');
  assert.equal(fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8'), '# Team rules\n');
  assert.equal(
    fs.readFileSync(path.join(root, '.claude/settings.json'), 'utf8'),
    '{"permissions":{"allow":[]}}\n',
  );
  assert.equal(fs.existsSync(path.join(root, 'AGENTS.md')), false);

  // Everything still works for the person who installed it.
  assert.ok(fs.existsSync(path.join(root, '.claude/skills/flow/SKILL.md')));
  assert.ok(fs.existsSync(path.join(root, '.agents/skills/flow/SKILL.md')));
  const local = JSON.parse(fs.readFileSync(path.join(root, '.claude/settings.local.json'), 'utf8'));
  assert.match(
    local.hooks.PreToolUse[0].hooks[0].command,
    /git rev-parse --path-format=absolute --git-common-dir[\s\S]*hook pre-bash/,
  );

  const config = root + '-run.json';
  process.on('exit', () => fs.rmSync(config, {force: true}));
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  const installed = path.join(root, '.flowkit/bin/flowkit');
  assert.equal(run(installed, ['start', 'mine', '--config', config]).status, 0);
  const hook = run(installed, ['hook', 'claude-pre-bash'], {
    input: JSON.stringify({tool_name: 'Bash', cwd: root, tool_input: {command: 'git commit -m x'}}),
  });
  assert.equal(hook.status, 2);

  // Re-running changes nothing, including the exclude file.
  const exclude = fs.readFileSync(path.join(root, '.git/info/exclude'), 'utf8');
  const second = run(cli, ['init', '--local']);
  assert.deepEqual(JSON.parse(second.stdout.trim().split('\n').at(-1)).changed, []);
  assert.equal(fs.readFileSync(path.join(root, '.git/info/exclude'), 'utf8'), exclude);
});
