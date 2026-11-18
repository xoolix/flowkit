const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

// `git commit` ships the index, not the working tree. These tests are about the gap
// between the two.
function project({commit = true} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-index-')));
  const config = root + '-run.json';
  process.on('exit', () => [root, config].forEach(item => fs.rmSync(item, {recursive: true, force: true})));
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const flowkit = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  git('init', '-q');
  write('sum.js', 'exports.sum = (a, b) => a - b;\n');
  write('legacy.js', 'exports.old = true;\n');
  if (commit) {
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  }
  fs.writeFileSync(
    config,
    JSON.stringify({tests: ['sum.test.js'], testCmd: [process.execPath, 'sum.test.js']}),
  );
  assert.equal(flowkit('start', 'fix', '--config', config).status, 0);
  write('sum.test.js', "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
  return {root, git, write, flowkit};
}

for (const commit of [true, false])
  test(`a stale staged version cannot ship behind a verified working tree (${commit ? 'with' : 'without'} a first commit)`, () => {
    const p = project({commit});
    // First attempt, staged — then corrected in the working tree and never staged again.
    p.write('sum.js', 'exports.sum = (a, b) => a + b + 1;\n');
    p.git('add', 'sum.js', 'sum.test.js');
    p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
    assert.equal(p.flowkit('verify').status, 0);

    const stale = p.flowkit('gate');
    assert.equal(stale.status, 2, 'a plain `git commit` would ship a + b + 1, which nothing verified');
    assert.match(stale.stderr, /sum\.js/);
    assert.match(stale.stderr, /staged/i);
    assert.match(stale.stderr, /git add/);
    assert.doesNotMatch(stale.stderr, /sum\.test\.js/, 'the test file is staged exactly as verified');

    p.git('add', 'sum.js');
    assert.equal(p.flowkit('gate').status, 0);
  });

test('committing part of the verified work is allowed', () => {
  const p = project();
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0);
  p.git('add', 'sum.js');
  assert.equal(p.flowkit('gate').status, 0, 'sum.test.js is left unstaged; what is staged matches');
});

test('a staged deletion of a file the verified candidate still has is stale too', () => {
  const p = project();
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  p.git('rm', '-q', '--cached', 'legacy.js');
  assert.equal(p.flowkit('verify').status, 0);
  const result = p.flowkit('gate');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /legacy\.js/);
});

// Findings from the cross-review of this gate, each reproduced before being fixed.

test('a staged path made only of whitespace is still checked', () => {
  const p = project();
  p.write(' ', 'first\n');
  p.git('add', '--', ' ');
  p.write(' ', 'verified\n');
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0);
  assert.equal(p.flowkit('gate').status, 2, 'the staged " " holds "first", which nothing verified');
});

test('user diff configuration cannot hide a staged submodule pointer', () => {
  const p = project();
  const sub = path.join(p.root, 'sub');
  fs.mkdirSync(sub);
  const subGit = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd: sub, encoding: 'utf8'});
  subGit('init', '-q');
  fs.writeFileSync(path.join(sub, 'a.txt'), 'A\n');
  subGit('add', '-A');
  subGit('commit', '-qm', 'A');
  const commitA = subGit('rev-parse', 'HEAD').stdout.trim();
  fs.writeFileSync(path.join(sub, 'a.txt'), 'B\n');
  subGit('commit', '-qam', 'B');
  const commitB = subGit('rev-parse', 'HEAD').stdout.trim();
  subGit('checkout', '-q', commitA);

  p.git('config', 'diff.ignoreSubmodules', 'all');
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0, 'verified with the submodule at A');
  // The index records B while the working tree, which is what was verified, stays at A.
  p.git('update-index', '--add', '--cacheinfo', `160000,${commitB},sub`);
  const result = p.flowkit('gate');
  assert.equal(result.status, 2, result.stdout + result.stderr);
  assert.match(result.stderr, /sub/);
});

test('the suggested git add treats file names as data, whatever they contain', () => {
  const p = project();
  const hostile = '$(touch pwned)';
  p.write(hostile, 'first\n');
  p.git('add', '--', hostile);
  p.write(hostile, 'verified\n');
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const blocked = p.flowkit('gate');
  assert.equal(blocked.status, 2);
  const suggested = blocked.stderr.match(/`(git add [^`]+)`/)[1];
  // Do what an agent would do with the advice: run it.
  const ran = spawnSync('sh', ['-c', suggested], {cwd: p.root, encoding: 'utf8'});
  assert.equal(ran.status, 0, ran.stderr);
  assert.equal(fs.existsSync(path.join(p.root, 'pwned')), false, 'the file name was executed');
  assert.equal(p.flowkit('gate').status, 0, 'and the advice actually staged the verified file');
});

test('commit modes that pick hunks while committing are refused during a run', () => {
  const p = project();
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const hook = command =>
    spawnSync(process.execPath, [cli, 'hook', 'claude-pre-bash'], {
      cwd: p.root,
      encoding: 'utf8',
      env,
      input: JSON.stringify({tool_name: 'Bash', cwd: p.root, tool_input: {command}}),
    });
  // A hunk-by-hunk commit builds a file version that exists nowhere before the command
  // runs, so no check made beforehand can have seen it.
  for (const command of [
    'git commit --patch -m x',
    'git commit -pm x',
    'git commit --interactive',
    'git add -A && git commit -p',
  ]) {
    const result = hook(command);
    assert.equal(result.status, 2, command);
    assert.match(result.stderr, /stage.*first|git add/i);
  }
  // Whole-file modes take their content from the verified working tree.
  for (const command of [
    'git commit -m x',
    'git commit -am "fix: p"',
    'git commit -m "--patch is mentioned" sum.js',
    'git commit --only sum.js -m x',
  ])
    assert.equal(hook(command).status, 0, command);
});

// The order a project may require (fuego-tdd): the red test in a commit of its own, then the
// implementation — both made after verify, without leaving the run.
test('the verified work can ship as a test commit then an implementation commit', () => {
  const p = project();
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const commit = message => p.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message);
  p.git('add', 'sum.test.js');
  assert.equal(p.flowkit('gate').status, 0, 'the test commit');
  assert.equal(commit('test: sum adds').status, 0);
  p.git('add', 'sum.js');
  assert.equal(p.flowkit('gate').status, 0, 'the implementation commit');
  const trailer = p.flowkit('commit-message').stdout.match(/^Verified-Tree: (\w+)$/m);
  assert.equal(commit('fix: sum adds').status, 0);
  assert.equal(trailer?.[1], p.git('rev-parse', 'HEAD^{tree}').stdout.trim());
});
