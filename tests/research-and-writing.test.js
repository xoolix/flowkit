const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const manifest = () => JSON.parse(read('skills.json')).skills;

// The kit had no way to settle an outside fact (SDD's /research-spike was dropped with the
// pipeline) and no reference for writing the documents agents read, which is most of what
// this kit is. Both now ship, and the flow names them where they are needed.
test('research ships and the flow reaches for it at intake, before the size is picked', () => {
  const skill = manifest().find(s => s.name === 'research');
  assert.equal(skill.role, 'on-demand');
  assert.equal(skill.origin, 'mattpocock/skills');
  assert.match(read('skills/research/SKILL.md'), /^name: research$/m);
  assert.match(read('skills/research/SKILL.md'), /primary sources/i);
  const flow = read('skills/flow/SKILL.md');
  const intake = flow.slice(flow.indexOf('## 1.'), flow.indexOf('## 2.'));
  assert.match(intake, /`research`/);
  assert.match(intake, /outside the repository/i);
  assert.match(intake, /size\s+or the design/i, 'only when the answer changes the work');
});

test('writing-for-agents ships with its mechanics file and is named where an agent doc is written', () => {
  const skill = manifest().find(s => s.name === 'writing-for-agents');
  assert.equal(skill.role, 'on-demand');
  assert.ok(fs.existsSync(path.join(kit, 'skills/writing-for-agents/SKILL-MECHANICS.md')));
  assert.match(read('skills/writing-for-agents/SKILL.md'), /context pointer/i);
  const flow = read('skills/flow/SKILL.md');
  assert.match(flow, /`writing-for-agents`/);
  const deliver = flow.slice(flow.indexOf('## 5.'));
  assert.match(deliver, /`writing-for-agents`/, 'beside the rule about where such a commit belongs');
});
