const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

test('a declared test file that does not exist on the candidate fails verification by name', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-missing-')));
  const config = root + '-run.json';
  process.on('exit', () => [root, config].forEach(item => fs.rmSync(item, {recursive: true, force: true})));
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  // The declared path has a typo, so the red replay would run a command that fails for
  // the wrong reason and be read as a genuine RED.
  fs.writeFileSync(
    config,
    JSON.stringify({tests: ['sum.tset.js'], testCmd: [process.execPath, '-e', "require('./sum.test.js')"]}),
  );
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  assert.equal(run('start', 'typo', '--config', config).status, 0);
  fs.writeFileSync(path.join(root, 'sum.test.js'), "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');

  const result = run('verify');
  assert.equal(result.status, 1);
  const verdict = JSON.parse(result.stdout.trim().split('\n').at(-1));
  const step = verdict.steps.find(entry => entry.name === 'tests-exist');
  assert.equal(step.ok, false);
  assert.match(step.reason, /sum\.tset\.js/);
});
