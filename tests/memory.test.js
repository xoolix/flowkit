const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');

const memorySection = () => {
  const flow = read('skills/flow/SKILL.md');
  const text = flow.slice(flow.search(/^## Memory/m));
  const end = text.slice(1).search(/^## /m);
  return end < 0 ? text : text.slice(0, end + 1);
};

test('the repository is the memory every machine reads; the memory tool keeps one machine and one person', () => {
  const memory = memorySection();
  assert.match(memory, phrase('every runtime, machine and teammate'));
  assert.match(memory, /where the work stands/);
  assert.match(memory, /tried and failed/);
});

test('durable facts are queued for promotion with their home, and taken after close like guardrails', () => {
  const memory = memorySection();
  assert.match(memory, /`## Promotions`/);
  for (const home of ['`guardrail`', 'ADR', 'glossary', '`AGENTS.md`', '.claude/rules'])
    assert.ok(memory.includes(home), home);
  assert.match(memory, /commit body/);
  assert.match(memory, /docs\(/);
  assert.match(memory, /user's yes/);
  assert.match(memory, phrase('pointer to its new home'));
  const flow = read('skills/flow/SKILL.md');
  assert.match(flow, /flowkit close`[\s\S]{0,200}queued guardrail[\s\S]{0,200}promotion/);
});

test('intake reads the repository before the memory tool', () => {
  assert.match(memorySection(), /ADRs[\s\S]{0,120}git log/);
});

test('the README says where durable memory lives', () => {
  assert.match(read('README.md'), phrase('promoted into the repository'));
});
