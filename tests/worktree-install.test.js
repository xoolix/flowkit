const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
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
  const noHooks = path.join(base, 'no-hooks');
  fs.mkdirSync(noHooks, {recursive: true});
  // No hook: this is the worktree the kit has to repair — made by an older install, by a
  // tool that creates it without a checkout, or in a repository whose hooks Git cannot
  // reach. The post-checkout hook has its own suite.
  git(root, '-c', `core.hooksPath=${noHooks}`, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  return {root, worktree, flowkit, git};
}

// What an older init left in a worktree: real directories instead of links, carrying the
// manifest that install wrote. `edited` is the other case — a file the worktree's own
// author changed, which the manifest does not account for.
function staleCopy(p, {edited = false} = {}) {
  for (const unit of ['.flowkit', 'flowkit.json', '.claude/skills/flow', '.agents/skills/flow'])
    fs.cpSync(path.join(p.root, unit), path.join(p.worktree, unit), {recursive: true, dereference: true});
  const manifestFile = path.join(p.worktree, '.flowkit/install.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const skill = path.join(p.worktree, '.claude/skills/flow/SKILL.md');
  fs.writeFileSync(skill, '# flow, as it was two versions ago\n');
  if (!edited) {
    manifest.files['.claude/skills/flow/SKILL.md'] = crypto
      .createHash('sha256')
      .update(fs.readFileSync(skill))
      .digest('hex');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  }
  return skill;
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

// The exclude file a local install writes is shared with every worktree, so whatever a
// link hides there is hidden in the main checkout too. Only the kit's own paths may go in
// it: a skill the project owns is the author's to commit, and a `git status` that stops
// listing it is a signal that disappeared without anyone deciding to remove it.
test("linking a worktree leaves the project's own untracked files visible in the main checkout", () => {
  const p = main();
  // Where a project keeps its own skills: one of them committed, so the directory is the
  // team's and Git reports what is in it file by file.
  fs.mkdirSync(path.join(p.root, '.agents/skills/theirs'), {recursive: true});
  fs.writeFileSync(path.join(p.root, '.agents/skills/theirs/SKILL.md'), '# theirs\n');
  p.git(p.root, 'add', '.agents');
  p.git(p.root, 'commit', '-qm', 'the project keeps a skill');

  const mine = '.agents/skills/house-style';
  fs.mkdirSync(path.join(p.root, mine), {recursive: true});
  fs.writeFileSync(path.join(p.root, mine, 'SKILL.md'), '# the house style\n');
  const before = p.git(p.root, 'status', '--porcelain').stdout;
  assert.match(before, /house-style/, 'the fixture is wrong: the skill was already invisible');

  p.flowkit(p.worktree, 'init');

  assert.equal(
    p.git(p.root, 'status', '--porcelain').stdout,
    before,
    'linking the worktree changed what Git reports in the main checkout',
  );
  // The worktree still gets the skill — and reports it as untracked, which is what the
  // main checkout reports too, because it is the project's file in both places.
  assert.ok(fs.existsSync(path.join(p.worktree, mine, 'SKILL.md')), 'the worktree lost the skill');
  assert.match(p.git(p.worktree, 'status', '--porcelain', '-uall').stdout, /house-style/);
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
  // The fixture wrote that skill, so it is the project's and nothing hides it — here or in
  // the main checkout, which reports it as untracked as well. Everything the kit linked
  // stays hidden, so those two paths are all Git has to say.
  assert.deepEqual(p.git(p.worktree, 'status', '--porcelain', '-uall').stdout.trim().split('\n').sort(), [
    '?? .agents/skills/brand-new',
    '?? .claude/skills/brand-new',
  ]);
});

test('a worktree that was never linked is left alone', () => {
  const p = main();
  // No init in the worktree: nobody asked for the kit there.
  assert.equal(p.flowkit(p.root, 'init').json.worktrees, undefined);
  assert.equal(fs.existsSync(path.join(p.worktree, '.flowkit')), false);
});

test('a linked worktree whose directory lost its .git does not stop init, and the others are still synced', () => {
  const p = main();
  p.flowkit(p.worktree, 'init');
  const healthy = path.join(path.dirname(p.root), 'wt2');
  p.git(
    p.root,
    '-c',
    `core.hooksPath=${path.join(path.dirname(p.root), 'no-hooks')}`,
    'worktree',
    'add',
    '-q',
    '-b',
    'feat/y',
    healthy,
  );
  p.flowkit(healthy, 'init');
  fs.rmSync(path.join(p.worktree, '.git'));
  const name = '.claude/skills/brand-new';
  fs.mkdirSync(path.join(p.root, name), {recursive: true});
  fs.writeFileSync(path.join(p.root, name, 'SKILL.md'), '# new\n');

  const result = p.flowkit(p.root, 'init');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(healthy, name, 'SKILL.md'), 'utf8'), '# new\n');
  assert.equal(fs.existsSync(path.join(p.worktree, name)), false);
});

test('a worktree of a project installed into the tree needs nothing: the files are tracked', () => {
  const p = main({local: false});
  // The branch carries the install, so there is nothing to link and init behaves normally.
  assert.ok(fs.existsSync(path.join(p.worktree, '.claude/skills/flow/SKILL.md')));
  const result = p.flowkit(p.worktree, 'init');
  assert.equal(result.json.linkedTo, undefined);
  // Tracked files arrive with the branch: they are the worktree's own, and no link of ours
  // ever replaces them — the kit is upgraded in place, as in any other checkout.
  for (const unit of ['.flowkit', '.claude/skills/flow'])
    assert.ok(!fs.lstatSync(path.join(p.worktree, unit)).isSymbolicLink(), `${unit} stays a real path`);
});

test('a worktree that kept a copy of the kit is adopted: links replace it', () => {
  const p = main();
  const stale = staleCopy(p);
  const result = p.flowkit(p.worktree, 'init');

  assert.equal(result.json.linkedTo, p.root);
  for (const unit of ['.flowkit', 'flowkit.json', '.claude/skills/flow', '.agents/skills/flow'])
    assert.ok(fs.lstatSync(path.join(p.worktree, unit)).isSymbolicLink(), `${unit} is a link now`);
  // Replacing the copy is the upgrade: the worktree reads what the install has today.
  assert.equal(
    fs.readFileSync(stale, 'utf8'),
    fs.readFileSync(path.join(p.root, '.claude/skills/flow/SKILL.md'), 'utf8'),
  );
  assert.ok(result.json.relinked.includes('.claude/skills/flow'), JSON.stringify(result.json.relinked));
  assert.match(result.stderr, /replaced|adopted|relinked/i);
  assert.equal(p.git(p.worktree, 'status', '--short').stdout.trim(), '');
});

test('a copy the worktree edited is kept, and init names it', () => {
  const p = main();
  const mine = staleCopy(p, {edited: true});
  const result = p.flowkit(p.worktree, 'init');

  assert.ok(result.json.kept.includes('.claude/skills/flow'), JSON.stringify(result.json.kept));
  assert.equal(fs.readFileSync(mine, 'utf8'), '# flow, as it was two versions ago\n');
  assert.ok(!fs.lstatSync(path.join(p.worktree, '.claude/skills/flow')).isSymbolicLink());
  assert.match(result.stderr, /\.claude\/skills\/flow/);
  // The rest of the copy was the kit's own, so it is still adopted.
  assert.ok(fs.lstatSync(path.join(p.worktree, '.flowkit')).isSymbolicLink());
});

test('init in a worktree that is already linked reports nothing to do', () => {
  const p = main();
  p.flowkit(p.worktree, 'init');
  const again = p.flowkit(p.worktree, 'init');
  assert.deepEqual(again.json.kept, [], 'a link of ours is not a file the worktree owns');
  assert.deepEqual(again.json.changed, []);
  assert.deepEqual(again.json.warnings, []);
});

test('installing in the main checkout adopts a worktree that kept a copy', () => {
  const p = main();
  staleCopy(p);
  const result = p.flowkit(p.root, 'init');
  assert.ok(
    result.json.worktrees?.some(entry => entry.startsWith(p.worktree)),
    JSON.stringify(result.json.worktrees),
  );
  assert.ok(fs.lstatSync(path.join(p.worktree, '.flowkit')).isSymbolicLink());
  assert.equal(p.git(p.worktree, 'status', '--short').stdout.trim(), '');
});
