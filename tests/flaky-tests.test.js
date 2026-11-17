const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const flow = fs.readFileSync(path.resolve(__dirname, '../skills/flow/SKILL.md'), 'utf8');
const verify = flow.slice(flow.indexOf('## 4. Verify'), flow.indexOf('### Security review'));

// A flaky test teaches the loop to rerun instead of fixing, and a red or green from it proves
// nothing — which is what verify's replay rests on.
test('the flow treats a flaky test as a defect to diagnose', () => {
  const rule = verify.slice(verify.search(/flaky/i) - 200, verify.search(/flaky/i) + 900);
  assert.match(rule, /same code/i);
  assert.match(rule, /`diagnosing-bugs`/);
});

test('rerunning, sleeps, retries and skips are named as not being fixes', () => {
  const rule = verify.slice(verify.search(/flaky/i), verify.search(/flaky/i) + 900);
  for (const dodge of [/until green|until it passes/i, /sleep/i, /retr(y|ies)/i, /skip/i])
    assert.match(rule, dodge);
});

test('a flaky test whose cause stays unknown is deleted only with the user, and the commit says why', () => {
  const rule = verify.slice(verify.search(/flaky/i), verify.search(/flaky/i) + 900);
  assert.match(rule, /delet/i);
  assert.match(rule, /user/i);
  assert.match(rule, /commit/i);
});
