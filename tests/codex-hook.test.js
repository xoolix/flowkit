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

function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-codex-')));
  dirs.push(root, root + '-run.json');
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'a.js'), '1\n');
  const run = (script, args, options = {}) =>
    spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8', env, ...options});
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  return {root, run, read, init: (...flags) => run(cli, ['init', ...flags])};
}

// Codex reads <repo>/.codex/hooks.json, runs hook commands from the session cwd with no
// project-dir variable, and speaks the same PreToolUse protocol as Claude Code: Bash on
// stdin as tool_input.command, exit 2 blocks with stderr as the reason.
test('init installs the same commit gate for Codex, runnable from the session cwd, and says it must be trusted', () => {
  const p = project();
  const result = p.init();
  assert.equal(result.status, 0, result.stderr);
  const hooks = JSON.parse(p.read('.codex/hooks.json'));
  const entry = hooks.hooks.PreToolUse.find(e => e.matcher === 'Bash');
  assert.match(
    entry.hooks[0].command,
    /git rev-parse --path-format=absolute --git-common-dir[\s\S]*hook pre-bash/,
  );
  assert.equal(entry.hooks[0].type, 'command');
  // The report tells the user about the one step the kit cannot do for them.
  const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.ok(report.changed.includes('.codex/hooks.json'));
  assert.match(report.warnings.join('\n'), /\/hooks/);
  assert.match(report.warnings.join('\n'), /trust/i);

  // Run exactly what Codex would run, from the project root, with Codex's stdin.
  const hook = command =>
    spawnSync('sh', ['-c', entry.hooks[0].command], {
      cwd: p.root,
      encoding: 'utf8',
      env,
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_use_id: 'x',
        turn_id: 'y',
        session_id: 'z',
        cwd: p.root,
        tool_input: {command},
      }),
    });
  assert.equal(hook('git commit -m x').status, 0, 'no active run');
  fs.writeFileSync(p.root + '-run.json', JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  assert.equal(
    p.run(path.join(p.root, '.flowkit/bin/flowkit'), ['start', 'w', '--config', p.root + '-run.json']).status,
    0,
  );
  const blocked = hook('git commit -m x');
  assert.equal(blocked.status, 2);
  assert.match(blocked.stderr, /flowkit verify/);
  assert.equal(hook('git status').status, 0);
});

test('an existing .codex/hooks.json keeps its entries, and re-running init changes nothing', () => {
  const p = project();
  fs.mkdirSync(path.join(p.root, '.codex'));
  fs.writeFileSync(
    path.join(p.root, '.codex/hooks.json'),
    JSON.stringify({
      hooks: {PreToolUse: [{matcher: 'Bash', hooks: [{type: 'command', command: 'theirs'}]}], Stop: []},
    }),
  );
  assert.equal(p.init().status, 0);
  const first = p.read('.codex/hooks.json');
  const hooks = JSON.parse(first);
  assert.equal(hooks.hooks.PreToolUse.length, 2);
  assert.equal(hooks.hooks.PreToolUse[0].hooks[0].command, 'theirs');
  assert.deepEqual(hooks.hooks.Stop, []);
  const second = p.init();
  assert.deepEqual(JSON.parse(second.stdout.trim().split('\n').at(-1)).changed, []);
  assert.equal(p.read('.codex/hooks.json'), first);
});

test('--local keeps the Codex hook out of the team repository too', () => {
  const p = project();
  spawnSync('git', ['add', '-A'], {cwd: p.root});
  spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base'], {cwd: p.root});
  assert.equal(p.init('--local').status, 0);
  assert.ok(fs.existsSync(path.join(p.root, '.codex/hooks.json')));
  assert.equal(
    spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {cwd: p.root, encoding: 'utf8'})
      .stdout,
    '',
  );
});

test('the Claude adapter name still works as an alias', () => {
  const p = project();
  p.init();
  for (const name of ['pre-bash', 'claude-pre-bash']) {
    const r = p.run(path.join(p.root, '.flowkit/bin/flowkit'), ['hook', name], {
      input: JSON.stringify({tool_name: 'Bash', cwd: p.root, tool_input: {command: 'git status'}}),
    });
    assert.equal(r.status, 0, name);
  }
});
