const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');

test('guardrail ships as a core skill that classifies a mistake, climbs a ladder, proves the rule and proposes it', () => {
  const skill = JSON.parse(read('skills.json')).skills.find(s => s.name === 'guardrail');
  assert.ok(skill, 'declared in skills.json');
  assert.equal(skill.role, 'core');

  const text = read('skills/guardrail/SKILL.md');
  assert.match(text, /^name: guardrail$/m);
  assert.doesNotMatch(text, /disable-model-invocation/, 'the flow invokes it, so the model must be able to');
  for (const kind of ['mechanical', 'type', 'logic', 'judgement'])
    assert.match(text, new RegExp(`\\*\\*${kind}`, 'i'));
  for (const rung of ['no-restricted-syntax', 'no-restricted-imports', 'banned-api', 'ast-grep'])
    assert.match(text, new RegExp(rung));
  assert.match(text, /\bred\b[\s\S]*baseline/i, 'the rule test fails on the baseline');
  assert.match(text, /whole `lint`/, 'and the project lint passes on the current code');
  assert.match(
    text,
    /`regress` in `flowkit\.json` does not run the lint command[\s\S]{0,80}add it before `flowkit start`/,
    'a lint verify never runs proves nothing green',
  );
  assert.match(text, /guardrail-<slug>/, 'each rule gets its own run');
  assert.match(text, /chore\(lint\)/);
  assert.match(text, /user's yes/);
});

test("guardrail carries pstack's correct: architecture first, messages that name the fix, ratchets and dated exceptions", () => {
  const text = read('skills/guardrail/SKILL.md');
  assert.match(text, /pstack[\s\S]{0,200}`correct`[\s\S]{0,200}MIT/, 'credits the upstream skill');
  const classes = text.slice(text.indexOf('## 2.'), text.indexOf('## 3.'));
  assert.ok(classes.indexOf('**Architecture') > -1, 'an architecture class');
  assert.ok(classes.indexOf('**Architecture') < classes.indexOf('**Type'), 'tried before a type');
  assert.match(text, /`message` names what to use instead/);
  assert.match(text, /prose rule[\s\S]{0,200}delete\s+that\s+prose\s+in\s+the\s+same\s+commit/i);
  assert.match(text, /ratchet/i);
  assert.match(text, /--suppress-rule/, 'ESLint bulk suppressions');
  assert.match(text, /--add-noqa/, 'ruff');
  assert.match(text, /ast-grep-ignore/, 'ast-grep suppresses the hit on its line');
  assert.doesNotMatch(text, /`ignores`/, 'ignores skips whole files, future hits included: no ratchet');
  const proof = text.slice(text.indexOf('## 5.'), text.indexOf('## 6.'));
  assert.match(
    proof,
    /\*\*Architecture\.\*\*[\s\S]{0,400}fails\s+on\s+the\s+baseline/,
    'a removal is proven red too',
  );
  assert.match(text.slice(text.indexOf('## 6.')), /refactor/, 'and committed as a refactor, not chore(lint)');
  assert.match(text, /exception[\s\S]{0,200}reason[\s\S]{0,100}expiry[\s\S]{0,100}user's yes/i);
});

test('the flow attacks the premise before escalating, fixes only legitimate states with guards, and tests behaviour', () => {
  const flow = read('skills/flow/SKILL.md');
  const escalation = flow.slice(
    flow.indexOf('escalate in this order'),
    flow.indexOf('A regression `verify` reports'),
  );
  assert.match(escalation, /^\s*1\. [\s\S]*premise/m, 'the premise comes first');
  const phrase = words => new RegExp(words.split(' ').join('\\s+'));
  assert.match(flow, phrase('is a fix only when the state it handles is legitimate'));
  assert.match(
    flow,
    phrase('fails when the behaviour breaks and keeps passing when only the internals change'),
  );
});

test('init installs guardrail for Claude Code and Codex', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-gr-')));
  try {
    spawnSync('git', ['init', '-q'], {cwd: root});
    assert.equal(spawnSync(process.execPath, [cli, 'init'], {cwd: root, env}).status, 0);
    for (const dir of ['.claude/skills', '.agents/skills'])
      assert.ok(fs.existsSync(path.join(root, dir, 'guardrail', 'SKILL.md')), `${dir}/guardrail`);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('the flow calls guardrail at each of the four mistakes, and rules wait until the run is verified', () => {
  const flow = read('skills/flow/SKILL.md');
  const section = (from, to) => flow.slice(flow.indexOf(from), to ? flow.indexOf(to) : undefined);
  const implement = section('## 3. Implement', '## 4. Verify');
  const verify = section('## 4. Verify', '### Security review');
  const crossReview = section('### Cross-review', '## 5. Deliver');

  assert.match(implement, /cause[\s\S]{0,300}`guardrail`/, 'a bug cause');
  assert.match(flow, /user corrects[\s\S]{0,300}`guardrail`/, 'a user correction');
  assert.match(verify, /`guardrail`/, 'a regression the change caused');
  assert.match(crossReview, /`guardrail`/, 'a finding that reproduced red');
  assert.match(flow, /## Guardrails/, 'queued in feature.md');
});
