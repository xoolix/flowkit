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

// A local install is invisible to Git, so a new worktree checks out the branch and gets no
// kit, no skills and no flowkit.json: the agent working there has no flow at all.
function main({local = true} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-wt-')));
  dirs.push(base);
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  const git = (cwd, ...args) => spawnSync('git', args, {cwd, encoding: 'utf8'});
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 'T');
  fs.writeFileSync(path.join(root, 'index.js'), 'module.exports = 1;\n');
  git(root, 'add', '-A');
  git(root, 'commit', '-qm', 'first');
  const flowkit = (cwd, ...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8', env});
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  flowkit(root, 'init', local ? '--local' : '--shared');
  // A shared install only reaches a worktree once it is committed: that is the whole
  // difference between the two cases.
  if (!local) {
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'flowkit');
  }
  const worktree = path.join(base, 'wt');
  git(root, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  return {root, worktree, flowkit, git};
}

test('a worktree of a locally installed project links to it instead of installing again', () => {
  const p = main();
  assert.equal(fs.existsSync(path.join(p.worktree, '.flowkit')), false, 'nothing there to start with');

  const result = p.flowkit(p.worktree, 'init');
  assert.equal(result.json.linkedTo, p.root);
  assert.match(result.stderr, /linked to the install in/);
  assert.match(result.stderr, /runs and evidence stay in this worktree/);

  // The kit runs from the worktree by the path the skill tells the agent to use.
  for (const unit of ['.flowkit', 'flowkit.json', '.claude/skills/flow', '.agents/skills/flow']) {
    const at = path.join(p.worktree, unit);
    assert.ok(fs.lstatSync(at).isSymbolicLink(), `${unit} is a link`);
    assert.ok(fs.existsSync(at), `${unit} resolves`);
  }
  const version = spawnSync(process.execPath, ['.flowkit/bin/flowkit', 'skills'], {
    cwd: p.worktree,
    encoding: 'utf8',
    env,
  });
  assert.equal(version.status, 0, version.stderr);
  assert.match(version.stderr, /^flow\s+entry\s+claude: installed\s+codex: installed/m);

  // One source: upgrading the main install reaches the worktree with no second step.
  fs.writeFileSync(path.join(p.root, '.claude/skills/flow/SKILL.md'), '# edited\n');
  assert.equal(fs.readFileSync(path.join(p.worktree, '.claude/skills/flow/SKILL.md'), 'utf8'), '# edited\n');

  // The shared exclude file already covers these paths, so the worktree stays clean.
  assert.equal(p.git(p.worktree, 'status', '--short').stdout.trim(), '');
});

test('the evidence of a worktree run stays in that worktree', () => {
  const p = main();
  p.flowkit(p.worktree, 'init');
  const config = path.join(p.worktree, 'run.json');
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: ['true'], scope: ['index.js']}));
  assert.equal(p.flowkit(p.worktree, 'start', 'in-worktree', '--config', config).status, 0);
  assert.equal(JSON.parse(p.flowkit(p.worktree, 'status').stdout).id, 'in-worktree');
  // The main worktree is unaffected: its own run pointer is independent.
  assert.equal(JSON.parse(p.flowkit(p.root, 'status').stdout).id, null);
});

test('a file the worktree already has is never replaced by a link', () => {
  const p = main();
  fs.mkdirSync(path.join(p.worktree, '.claude/skills/flow'), {recursive: true});
  fs.writeFileSync(path.join(p.worktree, '.claude/skills/flow/SKILL.md'), '# mine\n');
  const result = p.flowkit(p.worktree, 'init');
  assert.ok(result.json.kept.includes('.claude/skills/flow'), result.json.kept.join(' '));
  assert.equal(fs.readFileSync(path.join(p.worktree, '.claude/skills/flow/SKILL.md'), 'utf8'), '# mine\n');
});

test('installing in the main checkout brings its linked worktrees up to date', () => {
  const p = main();
  p.flowkit(p.worktree, 'init');
  // The kit gains a skill: in the worktree it has no link yet, because links are made for
  // what existed when it was linked.
  const name = '.claude/skills/brand-new';
  fs.mkdirSync(path.join(p.root, name), {recursive: true});
  fs.writeFileSync(path.join(p.root, name, 'SKILL.md'), '# new\n');
  assert.equal(fs.existsSync(path.join(p.worktree, name)), false);

  const result = p.flowkit(p.root, 'init');
  assert.ok(
    result.json.worktrees?.some(entry => entry.startsWith(p.worktree)),
    JSON.stringify(result.json.worktrees),
  );
  assert.match(result.stderr, /linked worktrees brought up to date/);
  assert.equal(fs.readFileSync(path.join(p.worktree, name, 'SKILL.md'), 'utf8'), '# new\n');
  assert.equal(p.git(p.worktree, 'status', '--short').stdout.trim(), '');
});

test('a worktree that was never linked is left alone', () => {
  const p = main();
  // No init in the worktree: nobody asked for the kit there.
  assert.equal(p.flowkit(p.root, 'init').json.worktrees, undefined);
  assert.equal(fs.existsSync(path.join(p.worktree, '.flowkit')), false);
});

test('a worktree of a project installed into the tree needs nothing: the files are tracked', () => {
  const p = main({local: false});
  // The branch carries the install, so there is nothing to link and init behaves normally.
  assert.ok(fs.existsSync(path.join(p.worktree, '.claude/skills/flow/SKILL.md')));
  const result = p.flowkit(p.worktree, 'init');
  assert.equal(result.json.linkedTo, undefined);
});
