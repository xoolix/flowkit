const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const workflow = path.join(kit, '.github/workflows/ci.yml');

test('CI runs the tests on the Node floor package.json declares and on the current LTS, and the format check', () => {
  assert.ok(fs.existsSync(workflow), '.github/workflows/ci.yml');
  const ci = fs.readFileSync(workflow, 'utf8');
  const floor = JSON.parse(fs.readFileSync(path.join(kit, 'package.json'), 'utf8')).engines.node.match(
    /\d+/,
  )[0];
  const matrix = ci.match(/node-version:\s*\[([^\]]+)\]/);
  assert.ok(matrix, 'a node-version matrix');
  const versions = matrix[1].split(',').map(v => v.trim().replace(/['"]/g, ''));
  assert.ok(versions.includes(floor), `the floor, ${floor}`);
  assert.ok(versions.includes('22'), 'the current LTS');
  assert.match(ci, /^\s*pull_request:/m);
  assert.match(ci, /^\s*push:\s*$/m);
  assert.doesNotMatch(ci, /^\s*branches:/m, 'every push, on any branch');
  assert.match(ci, /run: npm test$/m);
  assert.match(ci, /run: npm run format:check$/m);
});
