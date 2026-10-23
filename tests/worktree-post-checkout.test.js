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

// A local install is invisible to Git, so `git worktree add` checks out the branch and
// leaves a worktree with no kit: no skills, no hooks, no flow. Whoever opens it next works
// without any of it. The repair cannot live in one runtime's session hook, because the
// worktree may be created by another runtime, by an IDE, or by git on a terminal — it has
// to live in Git itself.
function repo({local = true, hooksPath} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-pco-')));
  dirs.push(base);
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  const git = (cwd, ...args) => spawnSync('git', args, {cwd, encoding: 'utf8'});
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.email', 't@t');
  git(root, 'config', 'user.name', 'T');
  if (hooksPath) git(root, 'config', 'core.hooksPath', hooksPath);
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
  const init = flowkit(root, 'init', local ? '--local' : '--shared');
  if (!local) {
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'flowkit');
  }
  const hook = path.join(root, '.git/hooks/post-checkout');
  return {base, root, git, flowkit, init, hook};
}

test('init leaves Git able to install the kit by itself: an executable post-checkout hook', () => {
  const p = repo();
  assert.ok(fs.existsSync(p.hook), 'no post-checkout hook was installed');
  assert.match(fs.readFileSync(p.hook, 'utf8'), /flowkit/);
  assert.ok(fs.statSync(p.hook).mode & 0o111, 'the hook is not executable');
  assert.match(p.init.stderr, /worktree/i);
});

test('a worktree created by git alone comes up with the kit, linked and invisible to Git', () => {
  const p = repo();
  const worktree = path.join(p.base, 'wt');
  p.git(p.root, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);

  assert.ok(fs.existsSync(path.join(worktree, '.flowkit/bin/flowkit')), 'the worktree has no kit');
  assert.ok(
    fs.lstatSync(path.join(worktree, '.flowkit')).isSymbolicLink(),
    'the kit was copied into the worktree instead of linked to the install',
  );
  for (const skill of ['.claude/skills/flow/SKILL.md', '.agents/skills/flow/SKILL.md'])
    assert.ok(fs.existsSync(path.join(worktree, skill)), skill);
  assert.equal(
    p.git(worktree, 'status', '--porcelain').stdout.trim(),
    '',
    'the kit showed up as changes to commit',
  );
  // The evidence of a run belongs to the worktree that produced it, not to the install.
  assert.equal(fs.existsSync(path.join(worktree, '.flowkit/runs')), false);
});

test('the hook is silent where there is nothing to do: the main checkout, and a worktree that has the kit', () => {
  const p = repo();
  const worktree = path.join(p.base, 'wt');
  p.git(p.root, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  const linkedAt = fs.lstatSync(path.join(worktree, '.flowkit')).mtimeMs;

  // Switching branches in the worktree fires the hook again; the kit is already there.
  p.git(worktree, 'checkout', '-q', '-b', 'feat/y');
  assert.equal(fs.lstatSync(path.join(worktree, '.flowkit')).mtimeMs, linkedAt, 'the link was rewritten');

  // And in the main checkout the kit is the install itself, which is never a link.
  p.git(p.root, 'checkout', '-q', '-b', 'other');
  assert.equal(fs.lstatSync(path.join(p.root, '.flowkit')).isSymbolicLink(), false);
  assert.equal(p.git(p.root, 'status', '--porcelain').stdout.trim(), '');
});

test("a repository's own post-checkout hook is kept, and init says the worktrees are not covered", () => {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-pco-own-')));
  dirs.push(base);
  const root = path.join(base, 'repo');
  fs.mkdirSync(root);
  spawnSync('git', ['init', '-q', '-b', 'main'], {cwd: root});
  const theirs = '#!/bin/sh\necho theirs\n';
  fs.mkdirSync(path.join(root, '.git/hooks'), {recursive: true});
  fs.writeFileSync(path.join(root, '.git/hooks/post-checkout'), theirs, {mode: 0o755});
  const result = spawnSync(process.execPath, [cli, 'init', '--local'], {cwd: root, encoding: 'utf8', env});

  assert.equal(fs.readFileSync(path.join(root, '.git/hooks/post-checkout'), 'utf8'), theirs);
  assert.match(result.stderr, /post-checkout/);
  assert.match(result.json?.warnings?.join('\n') ?? result.stderr, /post-checkout/);
});

test('core.hooksPath puts the hooks out of reach, and init says so instead of writing where nothing reads', () => {
  const p = repo({hooksPath: '.husky'});
  assert.equal(fs.existsSync(p.hook), false, 'wrote a hook Git would not run');
  assert.match(p.init.stderr, /core\.hooksPath/);
  assert.match(p.init.stderr, /\.husky/);
});
