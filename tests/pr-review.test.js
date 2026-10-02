const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const kit = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(kit, p), 'utf8');

test('pr-review ships as an on-demand skill of this kit', () => {
  const skill = JSON.parse(read('skills.json')).skills.find(s => s.name === 'pr-review');
  assert.equal(skill.role, 'on-demand');
  assert.equal(skill.origin, 'flowkit');
  assert.match(read('skills/pr-review/SKILL.md'), /^name: pr-review$/m);
});

test('it reviews along three separate axes and never reranks across them', () => {
  const text = read('skills/pr-review/SKILL.md');
  for (const axis of ['Standards', 'Spec', 'Lean']) assert.match(text, new RegExp(`## ${axis}|\\*\\*${axis}\\*\\*`));
  assert.match(text, /parallel/i);
  assert.match(text, /lean-code/);
  assert.match(text, /code-review/);
  assert.match(text, /(do not|don't|never)\s+(merge|rerank)/i);
});

test('without a spec, the PR description is the spec; findings end as draft comments', () => {
  const text = read('skills/pr-review/SKILL.md');
  assert.match(text, /PR description|pull request description/i);
  assert.match(text, /comment-writer/);
  assert.match(text, /gh pr/);
});

test('the vendored skills stay verbatim and flow does not call pr-review', () => {
  assert.doesNotMatch(read('skills/code-review/SKILL.md'), /Lean|lean-code|pr-review/);
  assert.doesNotMatch(read('skills/flow/SKILL.md'), /pr-review/);
});
