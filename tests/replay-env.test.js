const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

function project(config) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-replay-')));
  const configFile = root + '-run.json';
  process.on('exit', () =>
    [root, configFile].forEach(item => fs.rmSync(item, {recursive: true, force: true})),
  );
  spawnSync('git', ['init', '-q'], {cwd: root});
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
  };
  const flowkit = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  write('.gitignore', 'node_modules/\nlocal.env.js\n');
  write('pkg/app/sum.js', 'exports.sum = (a, b) => a - b;\n');
  fs.writeFileSync(configFile, JSON.stringify(config));
  return {root, write, flowkit, start: () => flowkit('start', 'work', '--config', configFile)};
}
const step = (verdict, name) => verdict.steps.find(entry => entry.name === name);

test('dependency directories nested inside workspace packages reach the baseline replay', () => {
  const p = project({tests: ['pkg/app/sum.test.js'], testCmd: [process.execPath, 'pkg/app/sum.test.js']});
  // A pnpm/yarn workspace: each package has its own ignored node_modules.
  p.write('pkg/app/node_modules/five/index.js', 'module.exports = 5;\n');
  assert.equal(p.start().status, 0);
  p.write('pkg/app/sum.test.js', "if(require('./sum').sum(2,3)!==require('five'))process.exit(1)\n");
  p.write('pkg/app/sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(step(result.json, 'red').ok, true);
  assert.equal(step(result.json, 'red').suspect, undefined);
});

test('a replay that cannot run the tests at all is an environment problem, never RED', () => {
  // The tests need an ignored local file that no replay will ever contain, so they fail on
  // the baseline for a reason that has nothing to do with the change.
  const p = project({tests: ['pkg/app/sum.test.js'], testCmd: [process.execPath, 'pkg/app/sum.test.js']});
  p.write('local.env.js', 'module.exports = {ready: true};\n');
  assert.equal(p.start().status, 0);
  p.write(
    'pkg/app/sum.test.js',
    "if(!require('../../local.env.js').ready||require('./sum').sum(2,3)!==5)process.exit(1)\n",
  );
  p.write('pkg/app/sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 1, 'green in the workspace, but red was never established');
  const red = step(result.json, 'red');
  assert.equal(red.ok, false);
  assert.match(red.reason, /replay environment/i);
  assert.match(red.reason, /deps/);
  assert.match(result.stderr, /local\.env/, 'the control output says what is missing');
});

test('tests that pass on the baseline are still reported as not proving the change', () => {
  const p = project({tests: ['pkg/app/sum.test.js'], testCmd: [process.execPath, 'pkg/app/sum.test.js']});
  assert.equal(p.start().status, 0);
  p.write('pkg/app/sum.test.js', "require('./sum')\n");
  const result = p.flowkit('verify');
  assert.equal(result.status, 1);
  assert.match(step(result.json, 'red').reason, /passed on the baseline/i);
});
