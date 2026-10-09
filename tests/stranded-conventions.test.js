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

// Three real repositories were found working with no conventions at all: the commit that
// wrote AGENTS.md sat on a branch nobody had checked out any more. Nothing said so — the
// file was simply absent. These pin the two places that now say it.
function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-stranded-')));
  dirs.push(root);
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(root, 'index.js'), 'module.exports = 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  spawnSync(process.execPath, [cli, 'init', '--shared'], {cwd: root, encoding: 'utf8', env});
  return {root, git};
}

function conventionsOnABranch(p) {
  p.git('checkout', '-q', '-b', 'feat/thing');
  fs.writeFileSync(path.join(p.root, 'AGENTS.md'), '# Repo\n\n## Testing\n- vitest\n');
  p.git('add', 'AGENTS.md');
  p.git('commit', '-qm', 'agentes: convenciones');
  p.git('checkout', '-q', 'main');
}

test('an instruction file left on another branch is named, with the commit to cherry-pick', () => {
  const p = project();
  conventionsOnABranch(p);
  const result = spawnSync(process.execPath, [cli, 'skills'], {cwd: p.root, encoding: 'utf8', env});
  const {issues} = JSON.parse(result.stdout.trim().split('\n').at(-1)).guidance;
  const stranded = issues.find(issue => issue.includes('not on this branch'));
  assert.ok(stranded, issues.join(' | '));
  assert.match(stranded, /AGENTS\.md/);
  assert.match(stranded, /feat\/thing/);
  const commit = p.git('log', '--format=%h', '-1', 'feat/thing', '--', 'AGENTS.md').stdout.trim();
  assert.match(stranded, new RegExp(`git cherry-pick ${commit}`));
});

test('the hint is only given to a project that is actually working without conventions', () => {
  const p = project();
  conventionsOnABranch(p);
  // The other branch still has its copy, but this branch has the conventions both
  // runtimes read: nothing is missing here, so there is nothing to say.
  fs.writeFileSync(path.join(p.root, 'AGENTS.md'), '# Repo\n\n## Testing\n- vitest\n');
  const result = spawnSync(process.execPath, [cli, 'skills'], {cwd: p.root, encoding: 'utf8', env});
  const {issues} = JSON.parse(result.stdout.trim().split('\n').at(-1)).guidance;
  assert.equal(issues.filter(issue => issue.includes('not on this branch')).length, 0, issues.join(' | '));
});

test('flowkit start says it before any code is written, not only when asked', () => {
  const p = project();
  conventionsOnABranch(p);
  const config = path.join(p.root, 'run.json');
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: ['true'], scope: ['index.js']}));
  const result = spawnSync(process.execPath, [cli, 'start', 'r1', '--config', config], {
    cwd: p.root,
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /no instruction file at all/);
  assert.match(result.stderr, /not on this branch but exists on feat\/thing/);
});
