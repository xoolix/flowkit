const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));
const {NODE_TEST_CONTEXT, ...env} = process.env;
const skill = name => fs.readFileSync(path.resolve(__dirname, '../skills/flow', name), 'utf8');
const section = (text, from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to) : undefined);
const frontmatter = text => text.match(/^---\n([\s\S]*?)\n---/)[1];

// A cheaper model only where a wrong answer is cheap to spot: a wide search hands back
// anchors the main session reads before acting on them. Judgement — the review, the
// reproduction of its findings — stays on the session's model.
test('init installs a read-only explorer on a cheap model, and leaves the reviewer on the session model', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-economy-')));
  dirs.push(root);
  spawnSync('git', ['init', '-q'], {cwd: root});
  const init = spawnSync(process.execPath, [cli, 'init'], {cwd: root, encoding: 'utf8', env});
  assert.equal(init.status, 0, init.stderr);

  const explorer = frontmatter(fs.readFileSync(path.join(root, '.claude/agents/flow-explorer.md'), 'utf8'));
  assert.match(explorer, /^name: flow-explorer$/m);
  assert.match(explorer, /^model: haiku$/m);
  const tools = explorer.match(/^tools: (.*)$/m)[1].split(/,\s*/);
  assert.deepEqual(
    tools.filter(tool => !['Read', 'Grep', 'Glob'].includes(tool)),
    [],
    'read-only tools',
  );

  const reviewer = frontmatter(fs.readFileSync(path.join(root, '.claude/agents/flow-reviewer.md'), 'utf8'));
  assert.doesNotMatch(reviewer, /^model:/m);
});

test('the Explore brief sends wide searches to flow-explorer', () => {
  const brief = section(skill('briefs.md'), '## Explore', '## Review');
  assert.match(brief, /`flow-explorer`/);
});

test('the Reproduce brief says why it stays on the session model', () => {
  const brief = section(skill('briefs.md'), '## Reproduce', '## Slice');
  assert.match(brief, /session'?s model/i);
  assert.match(brief, /CANNOT/);
  assert.match(brief, /dismiss/i);
});

test('a fix that fails verify twice escalates: the check, then effort, then the model — never a third try', () => {
  const verify = section(skill('SKILL.md'), '## 4. Verify', '### Cross-review');
  const steps = [/exercises? the behaviour/i, /\/effort high/, /bigger model/i].map(re => verify.search(re));
  assert.ok(
    steps.every(i => i >= 0),
    `all three steps present: ${steps}`,
  );
  assert.deepEqual(
    [...steps].sort((a, b) => a - b),
    steps,
    'in that order',
  );
  assert.match(verify, /model_reasoning_effort/, 'the Codex equivalent is named');
  assert.match(verify, /third attempt/i);
});

// Review finding (round 1): escalation must also cover a cause that diagnosis found but two
// fixes have not cured — that is exactly where a third try at the same fix tempts.
test('escalation applies after two failures on the same cause, whether or not diagnosis found it', () => {
  const verify = section(skill('SKILL.md'), '## 4. Verify', '### Cross-review');
  const trigger = verify.slice(verify.indexOf('fails twice'), verify.indexOf('escalate'));
  assert.ok(trigger.length > 0, 'the trigger sentence exists');
  assert.doesNotMatch(trigger, /not found|has not|didn'?t find/i, 'not conditioned on diagnosis failing');
  assert.match(trigger, /cause (is )?known|even when/i);
});
