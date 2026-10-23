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

// The kit's code is CommonJS and Node takes the module system from the nearest
// package.json: under a project whose own manifest says "type": "module", the installed
// copy would load as an ES module and `require` throws on bin/flowkit's first line.
function project(packageJson) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-esm-')));
  dirs.push(root);
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@t');
  git('config', 'user.name', 'T');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify(packageJson, null, 2));
  fs.writeFileSync(path.join(root, 'index.js'), 'export default 1;\n');
  git('add', '-A');
  git('commit', '-qm', 'first');
  spawnSync(process.execPath, [cli, 'init', '--local'], {cwd: root, encoding: 'utf8', env});
  return root;
}

test('the installed kit runs in a project whose package.json says "type": "module"', () => {
  const root = project({name: 'esm-project', type: 'module'});
  const result = spawnSync(process.execPath, ['.flowkit/bin/flowkit', 'status'], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {id: null});
});

test("the kit carries its own manifest, so the project's module system never reaches it", () => {
  const root = project({name: 'esm-project', type: 'module'});
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, '.flowkit/package.json'), 'utf8')), {
    type: 'commonjs',
  });
  // Hidden from Git like the rest of a local install: it is not the project's file.
  assert.equal(spawnSync('git', ['status', '--short'], {cwd: root, encoding: 'utf8'}).stdout.trim(), '');
});

test('a CommonJS project is unaffected', () => {
  const root = project({name: 'cjs-project'});
  const result = spawnSync(process.execPath, ['.flowkit/bin/flowkit', 'status'], {
    cwd: root,
    encoding: 'utf8',
    env,
  });
  assert.equal(result.status, 0, result.stderr);
});
