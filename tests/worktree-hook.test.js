const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// A worktree shares .git with the main checkout — so Claude Code loads the main
// checkout's settings.local.json there and CLAUDE_PROJECT_DIR points at the worktree —
// but a local install's files are excluded from Git and never reach the worktree.
function installedRepoWithWorktree() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-wt-')));
  dirs.push(base);
  const root = path.join(base, 'main'),
    worktree = path.join(base, 'wt');
  fs.mkdirSync(root);
  const git = (cwd, ...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd, encoding: 'utf8'});
  git(root, 'init', '-q');
  fs.writeFileSync(path.join(root, 'a.js'), '1\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'base');
  assert.equal(
    spawnSync(process.execPath, [cli, 'init', '--local'], {cwd: root, encoding: 'utf8', env}).status,
    0,
  );
  const noHooks = path.join(root, '.git/no-hooks');
  fs.mkdirSync(noHooks, {recursive: true});
  // No hook: this is the worktree the kit has to repair — made by an older install, by a
  // tool that creates it without a checkout, or in a repository whose hooks Git cannot
  // reach. The post-checkout hook has its own suite.
  git(root, '-c', `core.hooksPath=${noHooks}`, 'worktree', 'add', '-q', worktree, '-b', 'feature');
  assert.equal(fs.existsSync(path.join(worktree, '.flowkit')), false, 'the kit is not in the worktree');
  const hookCommand = JSON.parse(
    fs.readFileSync(path.join(root, '.claude/settings.local.json'), 'utf8'),
  ).hooks.PreToolUse.find(e => e.matcher === 'Bash').hooks[0].command;
  const codexCommand = JSON.parse(
    fs.readFileSync(path.join(root, '.codex/hooks.json'), 'utf8'),
  ).hooks.PreToolUse.find(e => e.matcher === 'Bash').hooks[0].command;
  const runHook = (command, shell, projectDir) =>
    spawnSync('sh', ['-c', shell], {
      cwd: projectDir,
      encoding: 'utf8',
      env: {...env, CLAUDE_PROJECT_DIR: projectDir},
      input: JSON.stringify({tool_name: 'Bash', cwd: projectDir, tool_input: {command}}),
    });
  return {root, worktree, hookCommand, codexCommand, runHook};
}

test('the Claude hook gates a commit from a worktree, where the kit files do not exist', () => {
  const p = installedRepoWithWorktree();
  const config = p.root + '-run.json';
  dirs.push(config);
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  // A run started in the worktree, as an agent working there would.
  const started = spawnSync(process.execPath, [cli, 'start', 'w', '--config', config], {
    cwd: p.worktree,
    encoding: 'utf8',
    env,
  });
  assert.equal(started.status, 0, started.stderr);
  const blocked = p.runHook('git commit -m x', p.hookCommand, p.worktree);
  assert.equal(blocked.status, 2, `stderr: ${blocked.stderr}`);
  assert.match(blocked.stderr, /flowkit verify/);
  assert.doesNotMatch(blocked.stderr, /Cannot find module/);
  assert.equal(p.runHook('git status', p.hookCommand, p.worktree).status, 0);
});

test('the Codex hook, run from the worktree cwd, finds the kit too', () => {
  const p = installedRepoWithWorktree();
  const config = p.root + '-run.json';
  dirs.push(config);
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  assert.equal(
    spawnSync(process.execPath, [cli, 'start', 'w', '--config', config], {
      cwd: p.worktree,
      encoding: 'utf8',
      env,
    }).status,
    0,
  );
  const blocked = p.runHook('git commit -m x', p.codexCommand, p.worktree);
  assert.equal(blocked.status, 2, `stderr: ${blocked.stderr}`);
  assert.doesNotMatch(blocked.stderr, /Cannot find module/);
});

test('a checkout that is not a Git repository at all fails open, silently', () => {
  const p = installedRepoWithWorktree();
  const stray = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-stray-')));
  dirs.push(stray);
  const result = p.runHook('git commit -m x', p.hookCommand, stray);
  assert.equal(result.status, 0);
  assert.doesNotMatch(result.stderr, /Cannot find module|Error/);
});
