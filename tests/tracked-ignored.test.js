const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

// A file can be tracked and still match .gitignore (added before the rule, or forced).
// Git commits it; a snapshot that only follows .gitignore would not see it.
test('a tracked file that .gitignore covers is part of the candidate, and the trailer matches the commit tree', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-tracked-')));
  const config = root + '-run.json';
  process.on('exit', () => [root, config].forEach(item => fs.rmSync(item, {recursive: true, force: true})));
  const git = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd: root, encoding: 'utf8'});
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
  };
  git('init', '-q');
  write('sum.js', 'exports.sum = (a, b) => a - b;\n');
  write('eval/data/latest.json', '{"v":1}\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  write('.gitignore', 'eval/data/\nout/\n');
  git('add', '.gitignore');
  git('commit', '-qm', 'ignore eval data (already tracked)');
  write('out/build.js', 'generated\n');

  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  fs.writeFileSync(
    config,
    JSON.stringify({tests: ['sum.test.js'], testCmd: [process.execPath, 'sum.test.js']}),
  );
  assert.equal(run('start', 'fix', '--config', config).status, 0);
  write('sum.test.js', "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
  write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  write('eval/data/latest.json', '{"v":2}\n');

  const verified = run('verify');
  assert.equal(verified.status, 0, verified.stderr);
  const verdict = JSON.parse(verified.stdout.trim().split('\n').at(-1));
  assert.ok(verdict.changed.includes('eval/data/latest.json'), 'a change to a tracked file is a change');
  assert.ok(!verdict.changed.includes('out/build.js'), 'untracked ignored output stays out');

  git('add', '-A');
  git('commit', '-qm', 'fix');
  assert.equal(verdict.candidate, git('rev-parse', 'HEAD^{tree}').stdout.trim());
  assert.equal(run('gate').status, 0, 'committing the verified work does not stale it');
});
