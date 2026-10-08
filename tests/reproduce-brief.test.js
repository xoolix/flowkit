const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const skill = name => fs.readFileSync(path.resolve(__dirname, '../skills/flow', name), 'utf8');

// Recorded runs showed review rounds with 3–6 new findings each, reproduced one after
// another in the main session: 6–13 verify attempts and the context full of test output.
// The reproduction of independent findings is the one step of the loop worth parallelising.
test('review findings are reproduced in parallel, one subagent per finding', () => {
  const flow = skill('SKILL.md');
  const review = flow.slice(flow.indexOf('### Cross-review'), flow.indexOf('## 5.'));
  assert.match(review, /in parallel/i);
  // Prose wraps: match across line breaks.
  assert.match(review, /one subagent per\s+finding/i);
  assert.match(review, /briefs\.md/);
  assert.match(review, /single one you reproduce\s+yourself/i, 'no subagent for a lone finding');
});

test('the Reproduce brief produces a failing test, never a fix or a verdict', () => {
  const briefs = skill('briefs.md');
  const brief = briefs.slice(briefs.indexOf('## Reproduce'), briefs.indexOf('## Slice'));
  assert.ok(brief.length > 0, 'the brief exists between Review and Slice');
  assert.match(brief, /two or more high or medium findings/i);
  assert.match(brief, /own worktree/i);
  assert.match(brief, /does not fix/i);
  assert.match(brief, /verbatim/i, 'the finding is passed as the reviewer wrote it');
  for (const part of ['GOAL:', 'KNOWN:', 'LOOK AT:', 'DONE WHEN:', 'RETURN:'])
    assert.match(brief, new RegExp(part));
  assert.match(brief, /\bRED\b/);
  assert.match(brief, /\bCANNOT\b/);
  assert.match(brief, /one message/i, 'all findings are launched together');
  assert.match(
    brief,
    /missing import|typo|wrong fixture/i,
    'a red for the wrong reason is not a reproduction',
  );
  assert.match(brief, /`verify`, then `review` again/);
});

test('sizing tells the agent what a non-converging review says about the size it chose', () => {
  const sizing = skill('sizing.md');
  const rule = sizing.slice(sizing.indexOf('Never move down'), sizing.indexOf('## S —'));
  assert.match(rule, /several files in different domains/i);
  assert.match(rule, /was L|should have been sliced/i);
});
