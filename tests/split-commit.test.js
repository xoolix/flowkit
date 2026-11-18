const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const flow = fs.readFileSync(path.resolve(__dirname, '../skills/flow/SKILL.md'), 'utf8');
const deliver = flow.slice(flow.indexOf('## 5. Deliver'), flow.indexOf('## Memory'));

// A project skill (fuego-tdd) wants the red test committed before the implementation. Done
// mid-run, the gate blocks it, and its message offers `close` — which abandons the run.
test('a project that wants the test in its own commit gets both commits after verify', () => {
  const at = deliver.search(/own commit/i);
  assert.ok(at >= 0, 'no rule for a test committed on its own');
  const rule = deliver.slice(at - 300, at + 900);
  assert.match(rule, /after `?(flowkit )?verify`?/i);
  assert.match(rule, /git add/);
  assert.match(rule, /commit-message/);
  assert.match(rule, /(never|do not)[^.]*close/i);
});
