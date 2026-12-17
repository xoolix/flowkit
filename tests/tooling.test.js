const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('the kit installs nothing: no dependencies of any kind, no lockfile', () => {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'])
    assert.equal(pkg[field], undefined, field);
  assert.ok(!fs.existsSync(path.join(kit, 'package-lock.json')));
});

test('prettier runs through npx at one pinned version, and the check covers what format writes', () => {
  const pin = /^npx -y prettier@\d+\.\d+\.\d+ /;
  assert.match(pkg.scripts.format, pin);
  assert.match(pkg.scripts['format:check'], pin);
  assert.equal(pkg.scripts.format.match(pin)[0], pkg.scripts['format:check'].match(pin)[0], 'same version');
  assert.equal(pkg.scripts.format.replace('--write', ''), pkg.scripts['format:check'].replace('--check', ''));
});

test("the kit's own regressions run the format check", () => {
  const {regress} = JSON.parse(read('flowkit.json'));
  assert.deepEqual(regress, [
    ['npm', 'test'],
    ['npm', 'run', 'format:check'],
  ]);
});

test('blame skips the one-time formatting commit', () => {
  assert.match(read('.git-blame-ignore-revs'), /^[0-9a-f]{40}$/m);
});
