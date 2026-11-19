const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = p => fs.readFileSync(path.resolve(__dirname, '..', p), 'utf8');

// A word cap on what a subagent returns cuts the last findings off — on the review axes, the
// ones the brief exists to find. The shape (one finding per entry, no preamble) keeps the
// answer short without a number.
test('subagent briefs and the explorer shape their answer without a word cap', () => {
  for (const file of ['skills/flow/briefs.md', 'agents/flow-explorer.md', 'skills/pr-review/SKILL.md'])
    assert.doesNotMatch(read(file), /\b(at most|under) \d+\s+words|word limit/i, file);
  assert.match(read('skills/flow/briefs.md'), /^RETURN: <exact shape of the answer[^>]*no preamble/m);
  assert.match(read('agents/flow-explorer.md'), /no preamble/i);
});

// pr-review's Standards and Spec axes reuse code-review's briefs, which end on a word cap; the
// vendored file stays verbatim, so pr-review replaces the cap where it hands those briefs on.
test('pr-review drops the word cap of the code-review briefs it reuses', () => {
  const text = read('skills/pr-review/SKILL.md');
  const start = text.indexOf('- **Standards** and **Spec**');
  const reuse = text.slice(start, text.indexOf('- **Lean**', start));
  assert.match(reuse, /word cap/i);
  assert.match(reuse, /One finding per entry, no preamble/);
});

test('verify.md says the reviewer key applies only when the session runtime is unknown', () => {
  const row = read('skills/flow/verify.md').match(/^\| `reviewer` \|.*$/m)[0];
  assert.match(row, /cannot be detected/);
  assert.match(row, /other one/);
});
