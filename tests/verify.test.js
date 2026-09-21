const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// A real Git project with a real test runner; only the change under test is scripted.
function project({commit = true} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-')));
  dirs.push(root);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
  };
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  git('init', '-q');
  write('sum.js', 'exports.sum = (a, b) => a - b;\n');
  write('.gitignore', 'deps/\n');
  if (commit) {
    git('add', '-A');
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'base');
  }
  const flowkit = (...args) => {
    // A nested `node --test` that inherits this variable reports success without running.
    const {NODE_TEST_CONTEXT, ...env} = process.env;
    const result = spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  const start = (config = {}) => {
    write(
      '../run-' + path.basename(root) + '.json',
      JSON.stringify({
        tests: ['sum.test.js'],
        testCmd: [process.execPath, '--test', 'sum.test.js'],
        ...config,
      }),
    );
    dirs.push(path.join(root, '../run-' + path.basename(root) + '.json'));
    return flowkit(
      'start',
      'fix-sum',
      '--config',
      path.join(root, '../run-' + path.basename(root) + '.json'),
    );
  };
  const sumTest =
    "const {test}=require('node:test');const assert=require('node:assert/strict');" +
    "test('adds',()=>assert.equal(require('./sum').sum(2,3),5));\n";
  return {root, write, git, flowkit, start, sumTest};
}
const step = (verdict, name) => verdict.steps.find(entry => entry.name === name);

test('tests that fail on the baseline and pass on the candidate verify the change', () => {
  const p = project();
  assert.equal(p.start().status, 0);
  p.write('sum.test.js', p.sumTest);
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.json.ok, true);
  assert.equal(step(result.json, 'red').ok, true);
  assert.notEqual(step(result.json, 'red').exitCode, 0);
  assert.equal(step(result.json, 'green').exitCode, 0);
  assert.deepEqual(result.json.changed.sort(), ['sum.js', 'sum.test.js']);
  assert.equal(typeof step(result.json, 'green').durationMs, 'number');
});

test('tests that already pass on the baseline do not prove the change', () => {
  const p = project();
  p.start();
  p.write('sum.test.js', "const {test}=require('node:test');test('vacuous',()=>require('./sum'));\n");
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 1);
  assert.equal(result.json.ok, false);
  assert.equal(step(result.json, 'red').ok, false);
  assert.match(step(result.json, 'red').reason, /pass(ed)? on the baseline/i);
});

test('a failing candidate is rejected', () => {
  const p = project();
  p.start();
  p.write('sum.test.js', p.sumTest);
  const result = p.flowkit('verify');
  assert.equal(result.status, 1);
  assert.equal(step(result.json, 'green').ok, false);
});

test('the baseline is the working tree at start, including uncommitted and untracked edits', () => {
  const p = project({commit: false});
  p.write('notes.md', 'local, never committed\n');
  p.start();
  p.write('sum.test.js', p.sumTest);
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.deepEqual(result.json.changed.sort(), ['sum.js', 'sum.test.js']);
});

test('a change outside the declared scope is rejected and named', () => {
  const p = project();
  p.start({scope: ['sum.js', 'sum.test.js']});
  p.write('sum.test.js', p.sumTest);
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  p.write('other.js', 'surprise\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 1);
  assert.equal(step(result.json, 'scope').ok, false);
  assert.match(step(result.json, 'scope').reason, /other\.js/);
});

test('scope accepts directory prefixes and globs', () => {
  const p = project();
  p.start({scope: ['*.js', 'lib/']});
  p.write('sum.test.js', p.sumTest);
  p.write('sum.js', "exports.sum = (a, b) => require('./lib/deep/add')(a, b);\n");
  p.write('lib/deep/add.js', 'module.exports = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test('a failing regression command blocks a change whose own tests pass', () => {
  const p = project();
  p.start({regress: [[process.execPath, '-e', 'process.exit(3)']]});
  p.write('sum.test.js', p.sumTest);
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 1);
  assert.equal(step(result.json, 'regress-1').exitCode, 3);
});

test('a test command that rewrites the project is rejected', () => {
  const p = project();
  p.start({
    testCmd: [
      process.execPath,
      '-e',
      "require('fs').writeFileSync('sum.js','exports.sum=(a,b)=>a+b;\\n');process.exit(require('./sum').sum(2,3)===5?0:1)",
    ],
    tests: [],
  });
  const result = p.flowkit('verify');
  assert.equal(result.status, 1);
  assert.match(JSON.stringify(result.json.steps), /changed the project/i);
});

test('ignored dependency directories are available to the baseline replay', () => {
  const p = project();
  p.write('deps/five.js', 'module.exports = 5;\n');
  p.start({deps: ['deps']});
  p.write(
    'sum.test.js',
    "const {test}=require('node:test');const assert=require('node:assert/strict');" +
      "test('adds',()=>assert.equal(require('./sum').sum(2,3),require('./deps/five')));\n",
  );
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(step(result.json, 'red').suspect, undefined);
});

test('a baseline failure that looks like a load error is flagged, not silently accepted as RED', () => {
  const p = project();
  p.start();
  p.write(
    'sum.test.js',
    "const {test}=require('node:test');const assert=require('node:assert/strict');" +
      "test('adds',()=>assert.equal(require('./add').add(2,3),5));\n",
  );
  p.write('add.js', 'exports.add = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(step(result.json, 'red').suspect, /Cannot find module/);
});

test('without new tests the run verifies but reports that no RED was proven', () => {
  const p = project();
  p.write('check.js', "process.exit(require('./sum').sum(2,3)===5?0:1)\n");
  p.git('add', '-A');
  p.start({tests: [], testCmd: [process.execPath, 'check.js']});
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const result = p.flowkit('verify');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.json.tdd, false);
  assert.equal(step(result.json, 'red'), undefined);
});

test('the gate passes only while the verified candidate is what is in the working tree', () => {
  const p = project();
  assert.equal(p.flowkit('gate').status, 0, 'no active run: nothing to gate');
  p.start();
  p.write('sum.test.js', p.sumTest);
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  const before = p.flowkit('gate');
  assert.equal(before.status, 2);
  assert.match(before.stderr, /flowkit verify/);
  assert.equal(p.flowkit('verify').status, 0);
  assert.equal(p.flowkit('gate').status, 0);
  p.git('add', '-A');
  p.git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'deliver');
  assert.equal(p.flowkit('gate').status, 0, 'committing the verified work does not stale it');
  p.write('sum.js', 'exports.sum = (a, b) => b + a;\n');
  const stale = p.flowkit('gate');
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /changed since/i);
  assert.equal(p.flowkit('close').status, 0);
  assert.equal(p.flowkit('gate').status, 0);
});

test('every verification is appended to the run history with its durations', () => {
  const p = project();
  p.start();
  p.write('sum.test.js', p.sumTest);
  assert.equal(p.flowkit('verify').status, 1);
  p.write('sum.js', 'exports.sum = (a, b) => a + b;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const status = p.flowkit('status');
  assert.equal(status.json.id, 'fix-sum');
  assert.equal(status.json.attempts, 2);
  assert.equal(status.json.verified, true);
  assert.equal(typeof status.json.totalMs, 'number');
});
