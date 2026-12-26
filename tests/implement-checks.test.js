const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const flow = fs.readFileSync(path.resolve(__dirname, '../skills/flow/SKILL.md'), 'utf8');
const section = (from, to) => flow.slice(flow.indexOf(from), flow.indexOf(to));
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');

test('while implementing, the agent runs the tests for what it changed and leaves the full suite to verify', () => {
  const implement = section('## 3. Implement', '## 4. Verify');
  assert.match(implement, phrase('only the tests for what you changed'));
  assert.match(implement, /full suite[\s\S]{0,80}regressions[\s\S]{0,40}`verify`, once/);
  assert.match(implement, phrase('passing test is not re-run'));
  assert.match(implement, /hard to reproduce[\s\S]{0,120}migration[\s\S]{0,120}blast-radius/);
});

test('work noticed on the way is listed in the delivery and left untouched', () => {
  assert.match(section('## 3. Implement', '## 4. Verify'), /noticed[\s\S]{0,80}delivery, untouched/);
  const report = section('Report in this order', 'Where the change is easier');
  const order = [
    'what changed',
    'summary as printed',
    'not covered',
    'noticed and left alone',
    'decision the user still owes',
  ];
  const at = order.map(item => report.search(phrase(item)));
  assert.ok(
    at.every(i => i >= 0),
    `all present: ${at}`,
  );
  assert.deepEqual(
    [...at].sort((a, b) => a - b),
    at,
    'in that order',
  );
});
