const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const flow = fs.readFileSync(path.resolve(__dirname, '../skills/flow/SKILL.md'), 'utf8');
const section = (from, to) => flow.slice(flow.indexOf(from), flow.indexOf(to));
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');
const security = () => section('### Security review', '### Blast radius');

test("the security review reads the repository's threat model first, and what it lists triggers the review", () => {
  const step = security();
  assert.match(step, /threat model/);
  assert.match(step, /`THREAT_MODEL\.md`/);
  assert.match(step, phrase('reads it first'));
  assert.match(step, /touches something it lists/);
});

test('a new entry point, data flow, dependency or trust boundary queues the model update under Promotions', () => {
  const step = security();
  for (const kind of ['entry point', 'data flow', 'dependency', 'trust boundary'])
    assert.match(step, phrase(kind), kind);
  assert.match(step, /`## Promotions`/);
  const homes = section('- **Delivery:** queue each durable fact', 'Then save a short session summary');
  assert.match(homes, /threat model[\s\S]{0,80}same\s+pull\s+request/);
});

test('a repository without a threat model is offered one, never handed one inside a run', () => {
  const step = security();
  assert.match(step, /no threat model[\s\S]{0,40}once[\s\S]{0,120}offered a draft/i);
  assert.match(step, phrase('never inside a run'));
});
