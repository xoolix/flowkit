const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));
const {NODE_TEST_CONTEXT, ...env} = process.env;

function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-install-')));
  dirs.push(root);
  spawnSync('git', ['init', '-q'], {cwd: root});
  const run = (script, args, options = {}) =>
    spawnSync(process.execPath, [script, ...args], {cwd: root, encoding: 'utf8', env, ...options});
  const read = name => fs.readFileSync(path.join(root, name), 'utf8');
  const installed = (...args) => run(path.join(root, '.flowkit/bin/flowkit'), args);
  return {root, read, installed, init: () => run(cli, ['init']), run};
}

test('init installs skills for both runtimes, the reviewer agent, the runtime and the commit hook', () => {
  const p = project();
  const result = p.init();
  assert.equal(result.status, 0, result.stderr);
  for (const skill of [
    'flow',
    'tdd',
    'lean-code',
    'slicing',
    'diagnosing-bugs',
    'codebase-design',
    'code-review',
    'grilling',
  ])
    for (const base of ['.claude/skills', '.agents/skills'])
      assert.ok(fs.existsSync(path.join(p.root, base, skill, 'SKILL.md')), `${base}/${skill}`);
  assert.ok(fs.existsSync(path.join(p.root, '.claude/skills/flow/briefs.md')));
  assert.ok(fs.existsSync(path.join(p.root, '.claude/agents/flow-reviewer.md')));
  assert.match(p.read('.flowkit/third-party/mattpocock-skills.LICENSE'), /MIT License/);
  assert.match(p.installed('help').stdout, /flowkit verify/);

  const settings = JSON.parse(p.read('.claude/settings.json'));
  const hook = settings.hooks.PreToolUse.find(entry => entry.matcher === 'Bash');
  assert.match(
    hook.hooks[0].command,
    /git rev-parse --path-format=absolute --git-common-dir[\s\S]*hook pre-bash/,
  );
  assert.deepEqual(JSON.parse(p.read('flowkit.json')), {regress: []});
  assert.match(p.read('AGENTS.md'), /flowkit:start[\s\S]*flow[\s\S]*flowkit:end/);
  // Claude Code reads AGENTS.md on its own when no CLAUDE.md exists: do not create one.
  assert.equal(fs.existsSync(path.join(p.root, 'CLAUDE.md')), false);
});

test('an existing CLAUDE.md hides AGENTS.md from Claude Code, so it gets an import, not a copy', () => {
  for (const [file, expected] of [
    ['CLAUDE.md', '@AGENTS.md'],
    ['.claude/CLAUDE.md', '@../AGENTS.md'],
  ]) {
    const p = project();
    fs.mkdirSync(path.dirname(path.join(p.root, file)), {recursive: true});
    fs.writeFileSync(path.join(p.root, file), '# House rules\n');
    assert.equal(p.init().status, 0);
    const text = p.read(file);
    assert.match(text, /^# House rules\n/);
    assert.ok(text.includes('flowkit:start') && text.split('\n').includes(expected), text);
    assert.doesNotMatch(text, /Building and fixing code/, 'the pointer prose lives only in AGENTS.md');
    assert.match(p.read('AGENTS.md'), /Building and fixing code/);
  }
});

test('a CLAUDE.md that already imports AGENTS.md is left untouched', () => {
  const p = project();
  fs.writeFileSync(path.join(p.root, 'CLAUDE.md'), '@AGENTS.md\n\n# Claude-only notes\n');
  assert.equal(p.init().status, 0);
  assert.equal(p.read('CLAUDE.md'), '@AGENTS.md\n\n# Claude-only notes\n');
});

test('init is idempotent and keeps what the project already had', () => {
  const p = project();
  fs.mkdirSync(path.join(p.root, '.claude'));
  fs.writeFileSync(
    path.join(p.root, '.claude/settings.json'),
    JSON.stringify({
      permissions: {allow: ['Bash(ls:*)']},
      hooks: {PreToolUse: [{matcher: 'Write', hooks: [{type: 'command', command: 'mine'}]}]},
    }),
  );
  fs.writeFileSync(path.join(p.root, 'AGENTS.md'), '# Ours\n\nKeep this.\n');
  fs.writeFileSync(path.join(p.root, 'flowkit.json'), JSON.stringify({regress: [['npm', 'test']]}));
  assert.equal(p.init().status, 0);
  const first = {settings: p.read('.claude/settings.json'), agents: p.read('AGENTS.md')};
  const second = p.init();
  assert.equal(second.status, 0);
  assert.deepEqual(JSON.parse(second.stdout.trim().split('\n').at(-1)).changed, []);
  assert.equal(p.read('.claude/settings.json'), first.settings);
  assert.equal(p.read('AGENTS.md'), first.agents);

  const settings = JSON.parse(first.settings);
  assert.deepEqual(settings.permissions, {allow: ['Bash(ls:*)']});
  assert.equal(settings.hooks.PreToolUse.length, 2);
  assert.match(first.agents, /^# Ours\n\nKeep this\.\n/);
  assert.deepEqual(JSON.parse(p.read('flowkit.json')), {regress: [['npm', 'test']]});
});

// The copy under .flowkit/ carries the runtime but not the skills it installed, so a plan
// made from it names no skill at all. Rewriting the manifest from that plan leaves every
// installed skill unrecorded: from then on the kit reads them as the project's, never
// upgrades them again, and — a worktree hides only what the manifest claims — stops hiding
// them from Git. The worktree hook runs this same copy to link a new worktree, which is
// why that path has to keep working.
test('init run from the installed copy refuses instead of forgetting the skills it installed', () => {
  const p = project();
  assert.equal(p.init().status, 0);
  const before = p.read('.flowkit/install.json');
  assert.match(before, /skills\/flow\/SKILL\.md/);

  const result = p.installed('init');

  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /kit checkout/);
  assert.equal(p.read('.flowkit/install.json'), before);
  assert.ok(fs.existsSync(path.join(p.root, '.claude/skills/flow/SKILL.md')));
});

test('a skill the project edited is left alone and reported; untouched ones are upgraded', () => {
  const p = project();
  p.init();
  const edited = path.join(p.root, '.claude/skills/lean-code/SKILL.md');
  fs.appendFileSync(edited, '\nOur house rule.\n');
  const untouched = path.join(p.root, '.claude/skills/slicing/SKILL.md');
  // Simulate an older kit version having installed different content for this file.
  const manifestFile = path.join(p.root, '.flowkit/install.json');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  fs.writeFileSync(untouched, 'old kit content\n');
  manifest.files['.claude/skills/slicing/SKILL.md'] = require('crypto')
    .createHash('sha256')
    .update('old kit content\n')
    .digest('hex');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest));

  const report = JSON.parse(p.init().stdout.trim().split('\n').at(-1));
  assert.match(fs.readFileSync(edited, 'utf8'), /Our house rule/);
  assert.ok(report.kept.includes('.claude/skills/lean-code/SKILL.md'));
  assert.match(fs.readFileSync(untouched, 'utf8'), /^---\nname: slicing/);
  assert.ok(report.changed.includes('.claude/skills/slicing/SKILL.md'));
});

test('the hook blocks git commit while the active run is unverified, and nothing else', () => {
  const p = project();
  p.init();
  fs.writeFileSync(path.join(p.root, 'a.js'), '1\n');
  const hook = command =>
    p.run(path.join(p.root, '.flowkit/bin/flowkit'), ['hook', 'claude-pre-bash'], {
      input: JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        cwd: p.root,
        tool_input: {command},
      }),
    });
  assert.equal(hook('git commit -m "x"').status, 0, 'no active run');

  const config = path.join(p.root, '..', path.basename(p.root) + '-run.json');
  dirs.push(config);
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  assert.equal(p.installed('start', 'work', '--config', config).status, 0);

  for (const command of ['git commit -m "x"', 'cd . && git -C . commit -am x', 'git add -A; git commit'])
    assert.equal(hook(command).status, 2, command);
  assert.match(hook('git commit -m x').stderr, /flowkit verify/);
  for (const command of ['git status', 'git commit-tree abc', 'npm test', 'git log --grep commit'])
    assert.equal(hook(command).status, 0, command);

  assert.equal(p.installed('verify').status, 0);
  assert.equal(hook('git commit -m "x"').status, 0, 'verified as it stands');
});
