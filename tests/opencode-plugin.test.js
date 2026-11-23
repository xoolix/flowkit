const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');
const {pathToFileURL} = require('url');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

function repo() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-opencode-')));
  dirs.push(root, root + '-run.json');
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'base');
  fs.writeFileSync(path.join(root, 'a.js'), '1\n');
  const flowkit = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  return {root, git, flowkit};
}

// OpenCode v2 loads a plugin as `export default {id, setup(ctx)}` and hands it a context whose
// hooks and transforms are registered by name; this stands in for it with the parts flowkit
// uses, and lets a test fire what OpenCode would fire.
async function load(directory) {
  const hooks = {};
  const transforms = {};
  const register = domain => ({
    hook: (name, fn) => void (hooks[`${domain}.${name}`] = fn),
    transform: fn => void (transforms[domain] = fn),
  });
  const ctx = {
    location: {directory, project: {directory, canonical: directory}},
    tool: register('tool'),
    shell: register('shell'),
    skill: register('skill'),
    agent: register('agent'),
  };
  const plugin = (await import(pathToFileURL(path.join(kit, 'opencode/plugin.mjs')).href)).default;
  assert.equal(typeof plugin.id, 'string');
  await plugin.setup(ctx);
  // OpenCode's bash tool is called `shell` and takes {command}; throwing blocks the call and
  // the message reaches the model.
  const shell = async command =>
    hooks['tool.execute.before']({tool: 'shell', sessionID: 's', agent: 'build', input: {command}});
  return {hooks, transforms, shell};
}

test('the OpenCode plugin blocks a commit while the run is unverified, and lets it through otherwise', async () => {
  const p = repo();
  const {shell} = await load(p.root);
  await shell('git commit -m x'); // no run: nothing to block

  fs.writeFileSync(p.root + '-run.json', JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  assert.equal(p.flowkit('start', 'w', '--config', p.root + '-run.json').status, 0);
  await assert.rejects(
    shell('git add -A && git commit -m x'),
    /flowkit: commit blocked[\s\S]*flowkit verify/,
  );
  await shell('git status'); // only commits are gated
  // A tool other than the shell is never the plugin's business.
  await load(p.root).then(({hooks}) =>
    hooks['tool.execute.before']({tool: 'read', input: {filePath: 'git commit'}}),
  );

  assert.equal(p.flowkit('verify').status, 0);
  await shell('git commit -m x');
});

test('the OpenCode plugin puts flowkit on the PATH of every shell command', async () => {
  const p = repo();
  const {hooks} = await load(p.root);
  const event = {
    command: 'flowkit status',
    cwd: p.root,
    timeout: 0,
    shell: '/bin/sh',
    env: {PATH: '/usr/bin:/bin'},
  };
  await hooks['shell.create.before'](event);
  const [first, ...rest] = event.env.PATH.split(path.delimiter);
  assert.equal(first, path.join(kit, 'bin'));
  assert.deepEqual(rest, ['/usr/bin', '/bin']);
  // An environment with no PATH still gets one that finds flowkit.
  const bare = {command: 'x', cwd: p.root, timeout: 0, shell: '/bin/sh', env: {}};
  await hooks['shell.create.before'](bare);
  assert.equal(bare.env.PATH.split(path.delimiter)[0], path.join(kit, 'bin'));
});

// What OpenCode's skill editor does with an add, for the parts the plugin uses.
async function skillsIn(directory) {
  const {transforms} = await load(directory);
  const added = [];
  const editor = {list: () => [], get: () => undefined, update() {}, remove() {}};
  transforms.skill({...editor, add: skill => added.push(skill)});
  return added;
}

test('in a repository that enabled flowkit, the plugin adds every skill the kit ships, from its checkout', async () => {
  const p = repo();
  assert.deepEqual(await skillsIn(p.root), [], 'not enabled: no skills');
  p.git('config', 'flowkit.enabled', 'true');
  const added = await skillsIn(p.root);
  const shipped = JSON.parse(fs.readFileSync(path.join(kit, 'skills.json'), 'utf8')).skills.map(s => s.name);
  assert.deepEqual(added.map(s => s.id).toSorted(), shipped.toSorted());

  const flow = added.find(s => s.id === 'flow');
  // The path is the kit's own file, so the links inside a skill resolve beside it.
  assert.equal(flow.path, path.join(kit, 'skills/flow/SKILL.md'));
  assert.equal(flow.name, 'flow');
  assert.match(flow.description, /^Take a coding request/);
  assert.doesNotMatch(flow.content, /^---/, 'the body only');
  assert.match(flow.content, /^# Flow/m);
  // A skill only the user invokes stays out of the model's list, as in Claude Code.
  assert.equal(added.find(s => s.id === 'pr-review').autoinvoke, false);
  assert.notEqual(flow.autoinvoke, false);
});

test('the plugin adds no skills where a per-checkout install already provides them', async () => {
  const p = repo();
  p.git('config', 'flowkit.enabled', 'true');
  assert.equal(spawnSync(process.execPath, [cli, 'init', '--local'], {cwd: p.root, env}).status, 0);
  assert.deepEqual(await skillsIn(p.root), []);
});

test('a linked worktree with its own install gets no plugin skills, even when the main checkout has none', async () => {
  const p = repo();
  p.git('config', 'flowkit.enabled', 'true');
  const worktree = p.root + '-wt';
  dirs.push(worktree);
  assert.equal(p.git('worktree', 'add', '-q', '--detach', worktree).status, 0);
  assert.equal(spawnSync(process.execPath, [cli, 'init', '--local'], {cwd: worktree, env}).status, 0);
  assert.ok(fs.existsSync(path.join(worktree, '.flowkit')), 'the worktree holds its own install');
  assert.ok(!fs.existsSync(path.join(p.root, '.flowkit')));
  assert.deepEqual(await skillsIn(worktree), []);
});

test('a linked worktree that has no install of its own gets the plugin skills, even when the main checkout has one', async () => {
  const p = repo();
  p.git('config', 'flowkit.enabled', 'true');
  assert.equal(spawnSync(process.execPath, [cli, 'init', '--local'], {cwd: p.root, env}).status, 0);
  const worktree = p.root + '-bare-wt';
  dirs.push(worktree);
  // Git skips the post-checkout hook that would link the kit in, as it does under a
  // core.hooksPath the kit does not write to.
  const add = p.git('-c', 'core.hooksPath=/nonexistent', 'worktree', 'add', '-q', '--detach', worktree);
  assert.equal(add.status, 0);
  assert.ok(!fs.existsSync(path.join(worktree, '.flowkit')));
  assert.ok((await skillsIn(worktree)).some(s => s.id === 'flow'));
});
