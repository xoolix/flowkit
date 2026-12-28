const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const flow = fs.readFileSync(path.resolve(__dirname, '../skills/flow/SKILL.md'), 'utf8');
const section = (from, to) => flow.slice(flow.indexOf(from), flow.indexOf(to));
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');
const security = () => section('### Security review', '### Blast radius');
const homes = () => section('- **Delivery:** queue each durable fact', 'Then save a short session summary');

test("the security review reads the repository's threat model first, and what it lists triggers the review", () => {
  const step = security();
  assert.match(step, /threat model/);
  assert.match(step, /`THREAT_MODEL\.md`/);
  assert.match(step, phrase('touches anything the threat model lists'));
});

// PR #4 review: an agent skips a section whose heading its diff does not match, so the
// model has to be opened while deciding whether the step runs, and the heading has to say so.
test('opening the threat model is part of deciding whether the security review runs', () => {
  assert.match(security().split('\n')[0], /threat model/);
  assert.match(security(), phrase('open it before deciding whether this step runs'));
  assert.match(security(), /`criticalPaths`,\s+or\s+touches\s+anything\s+the\s+threat\s+model\s+lists/);
});

test('a new entry point, data flow, dependency or trust boundary queues the model update under Promotions', () => {
  const step = security();
  for (const kind of ['entry point', 'data flow', 'dependency', 'trust boundary'])
    assert.match(step, phrase(kind), kind);
  assert.match(step, /`## Promotions`/);
  assert.match(homes(), /threat model[\s\S]{0,80}same\s+pull\s+request/);
});

// PR #4 review: after the user declined the draft, a later dependency must not queue an
// update to a model that does not exist.
test('the update is queued only where a threat model already exists; without one nothing is', () => {
  assert.match(security(), phrase('when the repository has a threat model'));
  assert.match(security(), phrase('without one gets nothing queued'));
  assert.match(homes(), phrase('already has a threat model'));
});

test('a repository without a threat model is offered one, never handed one inside a run', () => {
  const step = security();
  assert.match(step, /without one[\s\S]{0,80}once[\s\S]{0,120}offered\s+a\s+draft/i);
  assert.match(step, phrase('never inside a run'));
});
