const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const manifest = () => JSON.parse(fs.readFileSync(path.join(kit, 'skills.json'), 'utf8'));

test('the manifest is the list of what the kit ships: every skill directory is declared, and nothing else', () => {
  const declared = manifest()
    .skills.map(skill => skill.name)
    .sort();
  const shipped = fs
    .readdirSync(path.join(kit, 'skills'), {withFileTypes: true})
    .filter(item => item.isDirectory())
    .map(item => item.name)
    .sort();
  assert.deepEqual(declared, shipped);
  for (const skill of manifest().skills) {
    assert.ok(fs.existsSync(path.join(kit, 'skills', skill.name, 'SKILL.md')), skill.name);
    assert.ok(['entry', 'core', 'on-demand'].includes(skill.role), `${skill.name}: role`);
    assert.ok(typeof skill.when === 'string' && skill.when.trim(), `${skill.name}: when it is used`);
  }
  assert.equal(manifest().skills.filter(skill => skill.role === 'entry').length, 1);
});

test('a vendored skill names its upstream, version and a license file that ships with the kit', () => {
  const vendored = manifest().skills.filter(skill => skill.origin !== 'flowkit');
  assert.ok(vendored.length > 0);
  for (const skill of vendored) {
    assert.match(skill.origin, /^[\w.-]+\/[\w.-]+$/, `${skill.name}: origin is owner/repo`);
    assert.ok(skill.version, `${skill.name}: version`);
    assert.ok(fs.existsSync(path.join(kit, skill.license)), `${skill.name}: ${skill.license}`);
  }
});

test('flowkit skills reports, per runtime, what is installed, what the project kept as its own, and what is missing', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-skills-')));
  process.on('exit', () => fs.rmSync(root, {recursive: true, force: true}));
  spawnSync('git', ['init', '-q'], {cwd: root});
  const run = (script, ...args) =>
    spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8', env});
  // The team already has its own tdd skill for Codex.
  fs.mkdirSync(path.join(root, '.agents/skills/tdd'), {recursive: true});
  fs.writeFileSync(path.join(root, '.agents/skills/tdd/SKILL.md'), '---\nname: tdd\n---\nTeam version.\n');
  assert.equal(run(cli, 'init').status, 0);
  fs.appendFileSync(path.join(root, '.claude/skills/lean-code/SKILL.md'), '\nHouse rule.\n');
  fs.rmSync(path.join(root, '.claude/skills/grilling'), {recursive: true});

  const result = run(path.join(root, '.flowkit/bin/flowkit'), 'skills');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
  const status = Object.fromEntries(report.skills.map(skill => [skill.name, skill]));
  assert.deepEqual(
    Object.keys(status).sort(),
    manifest()
      .skills.map(skill => skill.name)
      .sort(),
  );
  assert.equal(status.flow.claude, 'installed');
  assert.equal(status.flow.codex, 'installed');
  assert.equal(status.tdd.claude, 'installed');
  assert.equal(status.tdd.codex, 'project');
  assert.equal(status['lean-code'].claude, 'edited');
  assert.equal(status.grilling.claude, 'missing');
  assert.equal(status.flow.role, 'entry');
  // A human can read it too.
  assert.match(result.stderr, /lean-code.*edited/);
  assert.match(result.stderr, /tdd.*project/);
});

test('only declared skills are installed', () => {
  const stray = path.join(kit, 'skills', 'zz-undeclared');
  fs.mkdirSync(stray);
  fs.writeFileSync(path.join(stray, 'SKILL.md'), '---\nname: zz-undeclared\n---\n');
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-skills-')));
  try {
    spawnSync('git', ['init', '-q'], {cwd: root});
    const result = spawnSync(process.execPath, [cli, 'init'], {cwd: root, encoding: 'utf8', env});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(fs.existsSync(path.join(root, '.claude/skills/zz-undeclared')), false);
    assert.ok(fs.existsSync(path.join(root, '.claude/skills/flow/SKILL.md')));
  } finally {
    fs.rmSync(stray, {recursive: true, force: true});
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('show-me ships as an on-demand skill and the flow skill points at it for contracts and delivery', () => {
  const skill = manifest().skills.find(s => s.name === 'show-me');
  assert.equal(skill.role, 'on-demand');
  assert.equal(skill.origin, 'humanlayer/skills');
  assert.match(fs.readFileSync(path.join(kit, skill.license), 'utf8'), /MIT License[\s\S]*HumanLayer/);
  assert.match(fs.readFileSync(path.join(kit, 'skills/show-me/SKILL.md'), 'utf8'), /^name: show-me$/m);
  const flow = fs.readFileSync(path.join(kit, 'skills/flow/SKILL.md'), 'utf8');
  assert.equal(
    (flow.match(/`show-me`/g) || []).length,
    3,
    'named for the M contract, the design step, and delivery',
  );
});

test('retro and pr ship from Pocock 1.3.1, every Pocock skill is pinned to that version, and flow uses pr for the PR body', () => {
  const skills = manifest().skills;
  const pocock = skills.filter(s => s.origin === 'mattpocock/skills');
  assert.ok(pocock.length >= 7, 'tdd, diagnosing-bugs, codebase-design, code-review, grilling, retro, pr');
  // One pin for all of them: the release, plus the upstream commit when the vendored
  // copies were taken past it. Mixed pins would hide which copies are stale.
  const pins = new Set(pocock.map(s => s.version));
  assert.equal(pins.size, 1, [...pins].join(' / '));
  assert.match([...pins][0], /^1\.3\.1(\+[0-9a-f]{7,40})?$/);
  assert.equal(skills.find(s => s.name === 'retro').role, 'on-demand');
  assert.equal(skills.find(s => s.name === 'pr').role, 'core');
  assert.match(fs.readFileSync(path.join(kit, 'skills/pr/SKILL.md'), 'utf8'), /Merge Danger/);
  assert.match(fs.readFileSync(path.join(kit, 'skills/retro/SKILL.md'), 'utf8'), /^name: retro$/m);
  // 1.3.1 renamed CONTEXT.md to GLOSSARY.md; a vendored copy still saying CONTEXT.md is stale.
  assert.doesNotMatch(fs.readFileSync(path.join(kit, 'skills/tdd/SKILL.md'), 'utf8'), /CONTEXT\.md/);
  const flow = fs.readFileSync(path.join(kit, 'skills/flow/SKILL.md'), 'utf8');
  assert.match(flow, /`pr`/);
  assert.match(flow, /pull request/i);
});

test('a project-owned copy of a kit skill is compared with the kit version, never replaced', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-drift-')));
  process.on('exit', () => fs.rmSync(root, {recursive: true, force: true}));
  spawnSync('git', ['init', '-q'], {cwd: root});
  const own = (name, mutate) => {
    const dir = path.join(root, '.agents/skills', name);
    fs.cpSync(path.join(kit, 'skills', name), dir, {recursive: true});
    if (mutate) fs.appendFileSync(path.join(dir, 'SKILL.md'), '\nlocal note\n');
  };
  own('grilling', false);
  own('tdd', true);
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  assert.equal(run('init', '--shared').status, 0);
  // Through the installed copy, which has no skills/ beside lib/: the comparison must
  // still know what the kit's files look like.
  const installed = path.join(root, '.flowkit/bin/flowkit');
  const result = spawnSync(process.execPath, [installed, 'skills', '--json'], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  const status = Object.fromEntries(
    JSON.parse(result.stdout.trim().split('\n').at(-1)).skills.map(s => [s.name, s]),
  );
  assert.equal(status.grilling.codex, 'project');
  assert.equal(status.grilling.differsFromKit, false);
  assert.equal(status.tdd.codex, 'project');
  assert.deepEqual(status.tdd.differsFromKit, ['SKILL.md']);
  assert.match(result.stderr, /tdd[^\n]*\n[^\n]*differs from the kit[^\n]*SKILL\.md/i);
  assert.doesNotMatch(result.stderr, /grilling.*differs/i);
  assert.match(
    fs.readFileSync(path.join(root, '.agents/skills/tdd/SKILL.md'), 'utf8'),
    /local note/,
    'never touched',
  );
});
