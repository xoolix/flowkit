const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');
const ladder = ['said', 'pointed', 'walked', 'ran', 'reproduced'];

const correctnessBrief = () => {
  const skill = read('skills/pr-review/SKILL.md');
  const text = skill.slice(skill.search(/^## \d+\. .*sub-agents in parallel/m));
  const start = text.search(/^- \*\*Correctness\*\*/m);
  const rest = text.slice(start + 1);
  return rest.slice(0, rest.search(/^- \*\*|^## /m));
};

test("pr-review's Correctness brief looks where grep stops and proves the one fact the change is safe because of", () => {
  const brief = correctnessBrief();
  assert.match(brief, phrase('where grep stops'));
  assert.match(brief, phrase('pinned version'));
  assert.match(brief, phrase('when things run'));
  assert.match(brief, phrase('another program reads'));
  assert.match(brief, phrase('a feature flag'));
  assert.match(brief, phrase('one fact the change is safe because of'));
  for (const rung of ladder) assert.match(brief, new RegExp(`\\b${rung}\\b`, 'i'), rung);
  assert.match(brief, /\bunproven\b/);
  assert.match(read('skills/pr-review/SKILL.md'), /pstack[\s\S]{0,200}`blast-radius`[\s\S]{0,200}MIT/);
});

test('the flow proves that fact with a script before cross-review when the change touches criticalPaths or is not trusted', () => {
  const flow = read('skills/flow/SKILL.md');
  const verify = flow.slice(flow.indexOf('## 4. Verify'), flow.indexOf('### Cross-review'));
  const step = verify.slice(verify.indexOf('### Blast radius'));
  assert.ok(verify.includes('### Blast radius'), 'a blast-radius step before cross-review');
  assert.match(step, /`criticalPaths`/);
  assert.match(step, phrase('small diff you do not trust'));
  assert.match(step, phrase('one fact the change is safe because of'));
  assert.match(step, phrase('where grep stops'));
  assert.match(step, /script[\s\S]{0,120}real code/);
  assert.match(step, /\bunproven\b/);
  assert.match(step, /delivery/);
});

test('the safety-fact script runs only in the reproduce step, behind the same gate as any code from a fork', () => {
  const brief = correctnessBrief();
  assert.match(
    brief,
    /write\s+the\s+script[\s\S]{0,80}do\s+not\s+run\s+it/i,
    'the sub-agent reads and writes; it runs nothing',
  );
  const skill = read('skills/pr-review/SKILL.md');
  const reproduce = skill.slice(skill.search(/^## \d+\. Reproduce/m), skill.search(/^## \d+\. Report/m));
  assert.match(reproduce, /safety-fact script/);
  assert.match(
    reproduce,
    /fork[\s\S]{0,400}safety-fact script|safety-fact script[\s\S]{0,400}fork/,
    'under the fork rule',
  );
});

test('the reproduce step takes the safety fact to the running app when a drive-<app> skill covers it', () => {
  const skill = read('skills/pr-review/SKILL.md');
  const reproduce = skill.slice(skill.search(/^## \d+\. Reproduce/m), skill.search(/^## \d+\. Report/m));
  assert.match(
    reproduce,
    /`drive-<app>`[\s\S]{0,200}reproduced in the running app|reproduced in the running app[\s\S]{0,200}`drive-<app>`/,
  );
});
