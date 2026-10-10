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

// Found by doing it: a second `start` took the active pointer from a verified run with an
// open review, and the gate stopped guarding that work. The run in flight has to win.
function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-onerun-')));
  dirs.push(root);
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(root, 'index.js'), 'module.exports = 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  spawnSync(process.execPath, [cli, 'init', '--shared'], {cwd: root, encoding: 'utf8', env});
  const config = path.join(root, 'run.json');
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: ['true'], scope: ['index.js']}));
  const flowkit = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  return {root, flowkit, config};
}

test('a second run is refused while one is active, naming the run and both ways out', () => {
  const p = project();
  assert.equal(p.flowkit('start', 'first', '--config', p.config).status, 0);
  const second = p.flowkit('start', 'second', '--config', p.config);
  assert.equal(second.status, 1);
  assert.match(second.stderr, /Run first is still active/);
  assert.match(second.stderr, /ungated/);
  assert.match(second.stderr, /flowkit verify/);
  assert.match(second.stderr, /flowkit close/);
  // The refusal leaves nothing behind: the active run and its store are untouched.
  assert.equal(JSON.parse(p.flowkit('status').stdout).id, 'first');
  const store = p.flowkit('status').stdout && path.join(p.root, '.git/flowkit');
  assert.equal(fs.existsSync(path.join(store, 'second')), false);
});

test('the same run may be re-started, and a closed one stops blocking the next', () => {
  const p = project();
  p.flowkit('start', 'first', '--config', p.config);
  // Same id: not a hijack, so the only objection is the existing directory.
  assert.match(p.flowkit('start', 'first', '--config', p.config).stderr, /already exists/);
  assert.equal(p.flowkit('close').status, 0);
  assert.equal(p.flowkit('start', 'second', '--config', p.config).status, 0);
  assert.equal(JSON.parse(p.flowkit('status').stdout).id, 'second');
});
