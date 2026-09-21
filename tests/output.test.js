const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

test('verify keeps command output out of stdout, shows it for the failing step, and stores it in the verdict', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-output-')));
  const config = root + '-run.json';
  process.on('exit', () => [root, config].forEach(item => fs.rmSync(item, {recursive: true, force: true})));
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  fs.writeFileSync(config, JSON.stringify({tests: ['check.js'], testCmd: [process.execPath, 'check.js']}));
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  assert.equal(run('start', 'noisy', '--config', config).status, 0);
  fs.writeFileSync(
    path.join(root, 'check.js'),
    "console.log('MARKER-'+'x'.repeat(3000));if(require('./sum').sum(2,3)!==5){console.error('EXPECTED-5-GOT-'+require('./sum').sum(2,3));process.exit(1)}\n",
  );

  const result = run('verify');
  assert.equal(result.status, 1);
  // The agent reads stdout: it must stay small however noisy the commands were.
  assert.ok(result.stdout.length < 1500, 'stdout is ' + result.stdout.length + ' bytes');
  assert.doesNotMatch(result.stdout, /MARKER-/);
  const verdict = JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.steps.find(step => step.name === 'green').ok, false);
  // The failing step's output is what the agent needs next, so the summary carries it.
  assert.match(result.stderr, /EXPECTED-5-GOT--1/);
  // Full evidence stays on disk, where the verdict points.
  const stored = JSON.parse(fs.readFileSync(verdict.verdictFile, 'utf8'));
  assert.match(stored.steps.find(step => step.name === 'green').tail, /EXPECTED-5-GOT--1/);
  assert.ok(fs.existsSync(path.join(path.dirname(verdict.verdictFile), 'green.log')));
});
