const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const skill = name => fs.readFileSync(path.resolve(__dirname, '../skills/flow', name), 'utf8');

// The skill is prose the agent follows; these pin what it must say so a later edit
// cannot quietly drop the step that real runs showed was missing.
test('the flow skill has a design step between the M contract and the code', () => {
  const flow = skill('SKILL.md');
  const step = flow.slice(flow.indexOf('## 2.'), flow.indexOf('## 3.'));
  assert.match(step, /[Dd]esign/);
  assert.match(step, /seam/i);
  assert.match(step, /tracer bullet/i);
  assert.match(step, /blocked_by|blocked by/i);
  assert.match(step, /before .*yes|for the yes|the yes/i, 'the design is what the user says yes to');
});

test('a task is a tracer bullet with its own proof; regressions are not a task', () => {
  const sizing = skill('sizing.md');
  const tasks = sizing.slice(sizing.indexOf('## Tasks'), sizing.indexOf('## L —'));
  assert.match(tasks, /blocked_by/);
  assert.match(tasks, /prefactor/i);
  assert.match(tasks, /not a task|is not a task/i);
  assert.match(tasks, /regression/i);
  const template = sizing.slice(sizing.indexOf('```markdown'), sizing.indexOf('## Design') + 200);
  assert.doesNotMatch(template, /regresi|regression/i, 'the template never suggests a regressions task');
});

test('seams and anticipated decisions come before the tasks in the M template', () => {
  const sizing = skill('sizing.md');
  const template = sizing.slice(
    sizing.indexOf('```markdown'),
    sizing.indexOf('```', sizing.indexOf('```markdown') + 3),
  );
  const seams = template.indexOf('## Seams');
  const design = template.indexOf('## Design');
  const tasks = template.indexOf('## Tasks');
  assert.ok(seams > 0 && design > seams && tasks > design, 'order: Seams, Design, Tasks');
  assert.match(template, /show-me|shape/i);
});

test('an M with many or dependent tasks is sized up to L', () => {
  const sizing = skill('sizing.md');
  assert.match(sizing, /more than (four|4) tasks/i);
  assert.match(sizing, /depend/i);
  assert.match(sizing.slice(0, sizing.indexOf('## S —')), /L/);
});
