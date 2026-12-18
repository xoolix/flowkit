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

function repo() {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-tracked-')));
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
  const init = (cwd, ...args) => {
    const result = spawnSync(process.execPath, [cli, 'init', ...args], {cwd, encoding: 'utf8', env});
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout.trim().split('\n').at(-1));
  };
  const commitFile = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), {recursive: true});
    fs.writeFileSync(path.join(root, rel), text);
    git(root, 'add', '-f', rel);
    git(root, 'commit', '-qm', `add ${rel}`);
  };
  return {base, root, git, init, commitFile};
}

test('a skill the team committed over a local kit copy is left to the project, whole, with no advice to delete it', () => {
  const r = repo();
  r.init(r.root, '--local');
  r.commitFile('.claude/skills/pr/SKILL.md', '---\nname: pr\ndescription: Our own pr.\n---\nTeam version.\n');
  const kitOnly = fs
    .readdirSync(path.join(r.root, '.claude/skills/pr'), {recursive: true})
    .filter(
      name => name !== 'SKILL.md' && fs.statSync(path.join(r.root, '.claude/skills/pr', name)).isFile(),
    );
  assert.ok(kitOnly.length > 0, 'the kit pr ships files beside SKILL.md');

  const report = r.init(r.root);
  assert.ok(report.skipped.includes('.claude/skills/pr'), JSON.stringify(report.skipped));
  assert.ok(!report.kept.some(file => file.startsWith('.claude/skills/pr/')), JSON.stringify(report.kept));
  assert.doesNotMatch(report.warnings.join('\n'), /delete one/);
  assert.match(fs.readFileSync(path.join(r.root, '.claude/skills/pr/SKILL.md'), 'utf8'), /Team version/);
  for (const name of kitOnly)
    assert.ok(
      fs.existsSync(path.join(r.root, '.claude/skills/pr', name)),
      `${name}: nothing in it is deleted either`,
    );
  assert.ok(
    fs.existsSync(path.join(r.root, '.agents/skills/pr/SKILL.md')),
    'the untracked copy is still the kit',
  );
});

test('in a worktree, the skills the branch tracks are skipped without advice to delete them', () => {
  const r = repo();
  r.commitFile('.agents/skills/tdd/SKILL.md', '---\nname: tdd\ndescription: Team tdd.\n---\nOurs.\n');
  r.commitFile('.agents/skills/house/SKILL.md', '---\nname: house\ndescription: Team rule.\n---\nOurs.\n');
  r.init(r.root, '--local');
  const worktree = path.join(r.base, 'wt');
  const noHooks = path.join(r.base, 'no-hooks');
  fs.mkdirSync(noHooks);
  r.git(r.root, '-c', `core.hooksPath=${noHooks}`, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);

  const report = r.init(worktree);
  assert.deepEqual(report.kept, []);
  assert.ok(report.skipped.includes('.agents/skills/tdd'), JSON.stringify(report.skipped));
  assert.ok(report.skipped.includes('.agents/skills/house'), JSON.stringify(report.skipped));
  assert.doesNotMatch(report.warnings.join('\n'), /delete one/);
  assert.ok(
    fs.lstatSync(path.join(worktree, '.claude/skills/flow')).isSymbolicLink(),
    'the kit is still linked',
  );

  fs.rmSync(path.join(worktree, '.agents/skills/tdd'), {recursive: true});
  const removed = r.init(worktree);
  assert.ok(removed.skipped.includes('.agents/skills/tdd'), JSON.stringify(removed.skipped));
  assert.ok(
    !fs.existsSync(path.join(worktree, '.agents/skills/tdd')),
    "a tracked deletion is the branch author's",
  );

  const again = spawnSync(process.execPath, [cli, 'init'], {cwd: r.root, encoding: 'utf8', env});
  assert.equal(again.status, 0, again.stderr);
});

test('a skill the branch tracks as a symlink is skipped in a worktree, and a tracked link to a directory does not stop init', () => {
  const r = repo();
  r.commitFile('docs/team/SKILL.md', '---\nname: team\ndescription: Team rule.\n---\nOurs.\n');
  fs.mkdirSync(path.join(r.root, '.agents/skills'), {recursive: true});
  fs.symlinkSync('../../docs/team', path.join(r.root, '.agents/skills/team'));
  r.git(r.root, 'add', '-f', '.agents/skills/team');
  r.git(r.root, 'commit', '-qm', 'link');
  r.init(r.root, '--local');
  fs.symlinkSync('../../../docs', path.join(r.root, '.claude/skills/pr/Assets'));
  r.commitFile('.claude/skills/pr/SKILL.md', '---\nname: pr\ndescription: Our own pr.\n---\nTeam version.\n');
  r.git(r.root, 'add', '-f', '.claude/skills/pr/Assets');
  r.git(r.root, 'commit', '-qm', 'pr references');
  assert.ok(r.init(r.root).skipped.includes('.claude/skills/pr'));

  const worktree = path.join(r.base, 'wt');
  const noHooks = path.join(r.base, 'no-hooks');
  fs.mkdirSync(noHooks);
  r.git(r.root, '-c', `core.hooksPath=${noHooks}`, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  const report = r.init(worktree);
  assert.ok(report.skipped.includes('.agents/skills/team'), JSON.stringify(report));
  assert.doesNotMatch(report.warnings.join('\n'), /delete one/);
});

test("a SKILL.md the team committed as a symlink to its own file makes the skill the project's", () => {
  const r = repo();
  r.init(r.root, '--local');
  r.commitFile('docs/pr.md', '---\nname: pr\ndescription: Our own pr.\n---\nTeam version.\n');
  fs.rmSync(path.join(r.root, '.claude/skills/pr/SKILL.md'));
  fs.symlinkSync('../../../docs/pr.md', path.join(r.root, '.claude/skills/pr/SKILL.md'));
  r.git(r.root, 'add', '-f', '.claude/skills/pr/SKILL.md');
  r.git(r.root, 'commit', '-qm', 'link pr');
  const report = r.init(r.root);
  assert.ok(report.skipped.includes('.claude/skills/pr'), JSON.stringify(report.skipped));
  assert.deepEqual(report.kept, []);
});

test('a tracked symlink that loops inside a kit skill does not stop init', () => {
  const r = repo();
  r.init(r.root, '--local');
  fs.symlinkSync('Assets', path.join(r.root, '.claude/skills/pr/Assets'));
  r.git(r.root, 'add', '-f', '.claude/skills/pr/Assets');
  r.git(r.root, 'commit', '-qm', 'loop');
  r.init(r.root);
});

test("a worktree's own bridge into its .agents/skills is left alone, and a link elsewhere is still reported", () => {
  const r = repo();
  r.commitFile('.agents/skills/team/SKILL.md', '---\nname: team\ndescription: Team rule.\n---\nOurs.\n');
  r.commitFile('.agents/skills/other/SKILL.md', '---\nname: other\ndescription: Other rule.\n---\nOurs.\n');
  r.init(r.root, '--local');
  assert.ok(
    fs.existsSync(path.join(r.root, '.claude/skills/team')),
    'the main checkout bridged it for Claude Code',
  );
  const worktree = path.join(r.base, 'wt');
  const noHooks = path.join(r.base, 'no-hooks');
  fs.mkdirSync(noHooks);
  r.git(r.root, '-c', `core.hooksPath=${noHooks}`, 'worktree', 'add', '-q', '-b', 'feat/x', worktree);
  fs.mkdirSync(path.join(worktree, '.claude/skills'), {recursive: true});
  fs.symlinkSync('../../.agents/skills/team', path.join(worktree, '.claude/skills/team'));
  const elsewhere = path.join(r.base, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(worktree, '.claude/skills/other'));

  const report = r.init(worktree);
  assert.ok(report.skipped.includes('.claude/skills/team'), JSON.stringify(report.skipped));
  assert.equal(fs.readlinkSync(path.join(worktree, '.claude/skills/team')), '../../.agents/skills/team');
  assert.deepEqual(report.kept, ['.claude/skills/other']);
});

test('an untracked edit to a kit file is still kept, and a committed shared install still upgrades', () => {
  const local = repo();
  local.init(local.root, '--local');
  fs.appendFileSync(path.join(local.root, '.claude/skills/lean-code/SKILL.md'), '\nHouse rule.\n');
  assert.ok(local.init(local.root).kept.includes('.claude/skills/lean-code/SKILL.md'));

  const shared = repo();
  shared.init(shared.root, '--shared');
  shared.git(shared.root, 'add', '-A');
  shared.git(shared.root, 'commit', '-qm', 'flowkit');
  const file = path.join(shared.root, '.claude/skills/slicing/SKILL.md');
  const manifestFile = path.join(shared.root, '.flowkit/install.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  fs.writeFileSync(file, 'old kit content\n');
  manifest.files['.claude/skills/slicing/SKILL.md'] = require('crypto')
    .createHash('sha256')
    .update('old kit content\n')
    .digest('hex');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  shared.git(shared.root, 'commit', '-qam', 'an older kit');

  const report = shared.init(shared.root);
  assert.deepEqual(report.skipped, []);
  assert.ok(report.changed.includes('.claude/skills/slicing/SKILL.md'));
  assert.match(fs.readFileSync(file, 'utf8'), /^---\nname: slicing/);
});
