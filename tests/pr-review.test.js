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
  for (const axis of ['Standards', 'Spec', 'Lean'])
    assert.match(text, new RegExp(`## ${axis}|\\*\\*${axis}\\*\\*`));
  assert.match(text, /parallel/i);
  assert.match(text, /lean-code/);
  assert.match(text, /code-review/);
  assert.match(text, /(do not|don't|never)\s+(merge|rerank)/i);
});

test('the Standards axis is given what the repo documents, not only the smell baseline', () => {
  const text = read('skills/pr-review/SKILL.md');
  // code-review's Standards brief takes a standards-source list its own step 3 builds; this
  // skill has to build one too, or the axis reviews against Fowler alone.
  assert.match(text, /AGENTS\.md/);
  assert.match(text, /standards-source list/);
});

test('a sub-agent is told not to fan out into more review agents', () => {
  const text = read('skills/pr-review/SKILL.md');
  assert.match(text, /do not spawn further agents/i);
  assert.match(text, /do not invoke a review skill/i);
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

// The user reviews colleagues' PRs to find defects. Standards, Spec and Lean read conformance
// and shape; the axes below are the ones that look for what breaks.
const section = (text, heading) => {
  const start = text.search(new RegExp(`^- \\*\\*${heading}\\*\\*`, 'm'));
  assert.ok(start >= 0, `no ${heading} brief`);
  const rest = text.slice(start + 1);
  const end = rest.search(/^- \*\*|^## /m);
  return rest.slice(0, end < 0 ? undefined : end);
};
const briefs = () => {
  const text = read('skills/pr-review/SKILL.md');
  return text.slice(text.search(/^## \d+\. .*sub-agents in parallel/m), text.search(/^## \d+\. Reproduce/m));
};

test('a Correctness axis always runs and attacks the change with concrete scenarios', () => {
  const brief = section(briefs(), 'Correctness');
  assert.match(brief, /always/i);
  assert.match(brief, /scenario/i);
  assert.match(brief, /file:line/);
  assert.match(brief, /high|medium|low/);
  assert.match(brief, /test that would fail/i);
  // A changed signature or contract breaks its callers, and they are outside the diff.
  assert.match(brief, /callers?/i);
  assert.match(brief, /outside the diff|beyond the diff/i);
  // Never a cheaper model at a stage whose misses nobody catches afterwards.
  assert.match(brief, /session's model/i);
});

test('a Security axis runs security-audit in guidance mode when the diff crosses a trust boundary', () => {
  const brief = section(briefs(), 'Security');
  assert.match(brief, /`security-audit`/);
  assert.match(brief, /guidance mode/i);
  assert.match(brief, /trust boundary/i);
  assert.match(brief, /criticalPaths/);
  assert.match(brief, /source only|read-only/i);
  assert.match(brief, /needs_validation|needs-validation/);
  // When it does not run, the report has to say so rather than look clean.
  assert.match(brief, /say(s)? why|says which/i);
});

test('findings are tried as failing tests before they become comments', () => {
  const text = read('skills/pr-review/SKILL.md');
  const step = text.slice(text.search(/^## \d+\. Reproduce/m), text.search(/^## \d+\. Report/m));
  assert.match(step, /high or medium|high\/medium/i);
  assert.match(step, /failing test/i);
  assert.match(step, /worktree/i);
  assert.match(step, /\.\.\/flow\/briefs\.md/);
  assert.match(step, /fork/i);
  assert.match(step, /(never|do not|don't) push/i);
  const comments = text.slice(text.search(/^## \d+\. Draft the comments/m));
  assert.match(comments, /reproduced/i);
  assert.match(comments, /question/i);
});

test('the report keeps five headings, Correctness first, and says what was reproduced', () => {
  const text = read('skills/pr-review/SKILL.md');
  const report = text.slice(text.search(/^## \d+\. Report/m), text.search(/^## \d+\. Draft the comments/m));
  const order = ['Correctness', 'Security', 'Standards', 'Spec', 'Lean'].map(axis =>
    report.indexOf(`\`## ${axis}\``),
  );
  assert.ok(
    order.every(i => i >= 0),
    `headings found at ${order}`,
  );
  assert.deepEqual(
    [...order].sort((a, b) => a - b),
    order,
  );
  assert.match(report, /reproduced/i);
});

test('the manifest and description say the review looks for what breaks', () => {
  const entry = JSON.parse(read('skills.json')).skills.find(s => s.name === 'pr-review');
  assert.match(entry.when, /Correctness/);
  assert.match(entry.when, /Security/);
  const description = read('skills/pr-review/SKILL.md').match(/^description: (.*)$/m)[1];
  assert.match(description, /Correctness/);
  assert.match(description, /Security/);
});

test('a reproduction never writes into the user checkout through shared dependencies', () => {
  const text = read('skills/pr-review/SKILL.md');
  const step = text.slice(text.search(/^## \d+\. Reproduce/m), text.search(/^## \d+\. Report/m));
  // Test setup that generates into node_modules (a Prisma client) would rewrite the user's copy.
  assert.doesNotMatch(step, /^- Link|link the main checkout/im);
  assert.match(step, /own dependencies/i);
  assert.match(step, /never a link/i);
});

test('the PR head is fetched from the PR, not from whatever origin points at', () => {
  const text = read('skills/pr-review/SKILL.md');
  const pin = text.slice(text.search(/^## 1\./m), text.search(/^## 2\./m));
  // origin can be a personal fork while the PR lives upstream.
  assert.doesNotMatch(pin, /git fetch origin/);
  assert.match(pin, /gh pr checkout <n> --detach/);
  assert.match(pin, /baseRefOid/);
});

test('a critical security finding is reproduced like a high one, not skipped', () => {
  // security-audit grades on a scale with critical; step 5 reproduces high and medium.
  const brief = section(briefs(), 'Security');
  assert.match(brief, /critical[^.]*\bhigh\b/i);
});

test('criticalPaths are read from the user checkout, where a local install keeps flowkit.json', () => {
  const text = read('skills/pr-review/SKILL.md');
  const step = text.slice(text.search(/^## 3\./m), text.search(/^## 4\./m));
  assert.match(step, /criticalPaths[^.]*(user's|main) checkout/i);
});

// A bug that was already on the base is not the author's to fix; charging it to their PR is
// noise that buries the findings that are theirs.
test('pre-existing defects are told apart and kept off the author PR', () => {
  const text = read('skills/pr-review/SKILL.md');
  for (const axis of ['Correctness', 'Security']) {
    const brief = section(briefs(), axis);
    assert.match(brief, /pre-existing/, `${axis} brief`);
    assert.match(brief, /introduced/, `${axis} brief`);
  }
  // Made reachable by the diff is the author's, even when the faulty line is older.
  assert.match(section(briefs(), 'Correctness'), /reachable/i);
  const step = text.slice(text.search(/^## \d+\. Reproduce/m), text.search(/^## \d+\. Report/m));
  assert.match(step, /introduced high or medium/i);
  const report = text.slice(text.search(/^## \d+\. Report/m), text.search(/^## \d+\. Draft the comments/m));
  assert.match(report, /pre-existing/i);
  const comments = text.slice(text.search(/^## \d+\. Draft the comments/m));
  assert.match(comments, /pre-existing[^.]*(never|not)[^.]*author/i);
});
