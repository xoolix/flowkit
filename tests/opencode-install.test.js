const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');
const {pathToFileURL} = require('url');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, XDG_CONFIG_HOME, OPENCODE_CONFIG_DIR, ...env} = process.env;
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

function machine() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-oc-home-')));
  dirs.push(home);
  const repo = path.join(home, 'repo');
  fs.mkdirSync(repo);
  spawnSync('git', ['init', '-q'], {cwd: repo});
  const install = (extra = {}) => {
    const result = spawnSync(process.execPath, [cli, 'opencode', 'install', '--json'], {
      cwd: repo,
      encoding: 'utf8',
      env: {...env, HOME: home, ...extra},
    });
    const report = result.status === 0 ? JSON.parse(result.stdout.trim().split('\n').at(-1)) : null;
    return {...result, report};
  };
  return {home, repo, install, config: path.join(home, '.config/opencode')};
}

const frontmatter = text => text.slice(4, text.indexOf('\n---', 4));
const body = text => text.slice(text.indexOf('\n---', 4) + 5);

test('opencode install sets OpenCode up once per machine: the plugin loader and the two agents', async () => {
  const m = machine();
  const result = m.install();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.report.dir, m.config);
  assert.deepEqual([...result.report.changed].sort(), [
    'agents/flow-explorer.md',
    'agents/flow-reviewer.md',
    'plugins/flowkit.js',
  ]);

  // The loader points at the kit's checkout, so a `git pull` of the kit updates the plugin.
  // OpenCode loads the .js loader as a module; Node before 22 reads a .js with no package.json as CommonJS.
  const asModule = path.join(m.home, 'loader.mjs');
  fs.copyFileSync(path.join(m.config, 'plugins/flowkit.js'), asModule);
  const loaded = (await import(pathToFileURL(asModule).href)).default;
  const plugin = (await import(pathToFileURL(path.join(kit, 'opencode/plugin.mjs')).href)).default;
  assert.equal(loaded, plugin);

  // The agents keep the kit's instructions; tool access becomes OpenCode permissions.
  for (const name of ['flow-explorer', 'flow-reviewer']) {
    const ours = fs.readFileSync(path.join(kit, 'agents', name + '.md'), 'utf8');
    const theirs = fs.readFileSync(path.join(m.config, 'agents', name + '.md'), 'utf8');
    assert.equal(body(theirs), body(ours), name);
    assert.match(frontmatter(theirs), /^mode: subagent$/m);
    assert.match(frontmatter(theirs), /^description: .+/m);
    assert.match(frontmatter(theirs), /action: edit, resource: "\*", effect: deny/);
    assert.match(frontmatter(theirs), /action: subagent, resource: "\*", effect: deny/);
    // A model name depends on the providers each developer has configured.
    assert.doesNotMatch(frontmatter(theirs), /^model:/m);
  }
  assert.match(
    frontmatter(fs.readFileSync(path.join(m.config, 'agents/flow-explorer.md'), 'utf8')),
    /action: shell, resource: "\*", effect: deny/,
  );
  assert.doesNotMatch(
    frontmatter(fs.readFileSync(path.join(m.config, 'agents/flow-reviewer.md'), 'utf8')),
    /action: shell/,
    'the reviewer inspects with git',
  );

  // Nothing is written into the repository it was run from.
  assert.deepEqual(fs.readdirSync(m.repo), ['.git']);
  // The person is told the two steps the install cannot take for them.
  assert.match(result.stderr, /opencode reload/);
  assert.match(result.stderr, /git config flowkit\.enabled true/);

  const again = m.install();
  assert.deepEqual(again.report.changed, []);
});

test('opencode install follows OPENCODE_CONFIG_DIR, then XDG_CONFIG_HOME', () => {
  const m = machine();
  const custom = path.join(m.home, 'custom');
  assert.equal(m.install({OPENCODE_CONFIG_DIR: custom}).report.dir, custom);
  assert.ok(fs.existsSync(path.join(custom, 'plugins/flowkit.js')));
  const xdg = path.join(m.home, 'xdg');
  assert.equal(m.install({XDG_CONFIG_HOME: xdg}).report.dir, path.join(xdg, 'opencode'));
});

test('opencode install leaves alone a file of the same name it did not write, and says so', () => {
  const m = machine();
  fs.mkdirSync(path.join(m.config, 'agents'), {recursive: true});
  fs.writeFileSync(path.join(m.config, 'agents/flow-reviewer.md'), 'theirs\n');
  const result = m.install();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(fs.readFileSync(path.join(m.config, 'agents/flow-reviewer.md'), 'utf8'), 'theirs\n');
  assert.ok(!result.report.changed.includes('agents/flow-reviewer.md'));
  assert.match(result.report.warnings.join('\n'), /agents\/flow-reviewer\.md/);
});

test('opencode install never writes through a symlink it did not make, even one that points nowhere', () => {
  const m = machine();
  const elsewhere = path.join(m.home, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.mkdirSync(path.join(m.config, 'agents'), {recursive: true});
  fs.symlinkSync(path.join(elsewhere, 'target.md'), path.join(m.config, 'agents/flow-reviewer.md'));
  const result = m.install();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(path.join(elsewhere, 'target.md')), 'wrote through the link');
  assert.ok(fs.lstatSync(path.join(m.config, 'agents/flow-reviewer.md')).isSymbolicLink());
  assert.ok(!result.report.changed.includes('agents/flow-reviewer.md'));
  assert.match(result.report.warnings.join('\n'), /agents\/flow-reviewer\.md/);
});
