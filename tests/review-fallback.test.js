const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// Each fake runtime gets its own behaviour, so "codex is down, claude answers" is expressible.
function project({codex = {findings: []}, claude = {findings: []}, policy} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-fallback-')));
  dirs.push(base);
  const root = path.join(base, 'repo'),
    tools = path.join(base, 'tools'),
    log = path.join(base, 'calls.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  fs.writeFileSync(path.join(root, 'feature.md'), '- B1: sum adds its operands\n');
  if (policy) fs.writeFileSync(path.join(root, 'flowkit.json'), JSON.stringify(policy));
  for (const [name, behaviour] of Object.entries({codex, claude})) {
    fs.writeFileSync(
      path.join(tools, name),
      `#!/usr/bin/env node
const fs=require('fs');const prompt=process.argv.at(-1);
fs.appendFileSync(process.env.FAKE_LOG,JSON.stringify({bin:${JSON.stringify(name)},prompt})+'\\n');
const b=${JSON.stringify(behaviour)};
if(b.exit){console.error(b.stderr||'');process.exit(b.exit);}
const answer=JSON.stringify({status:'complete',checked:b.checked||['B1'],findings:b.findings});
if(${JSON.stringify(name)}==='codex')console.log(JSON.stringify({item:{type:'agent_message',text:answer}}));
else console.log(JSON.stringify({type:'result',is_error:false,structured_output:JSON.parse(answer)}));
`,
    );
    fs.chmodSync(path.join(tools, name), 0o755);
  }
  // The markers of the session running these tests would decide who reviews; these cases
  // are about the other inputs, so they are stripped.
  const {NODE_TEST_CONTEXT, CLAUDECODE, CODEX_SESSION_ID, CODEX_THREAD_ID, ...inherited} =
    process.env;
  const env = {...inherited, PATH: tools + path.delimiter + process.env.PATH, FAKE_LOG: log};
  const flowkit = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  const config = path.join(base, 'run.json');
  fs.writeFileSync(
    config,
    JSON.stringify({
      tests: ['sum.test.js'],
      testCmd: [process.execPath, 'sum.test.js'],
      contract: 'feature.md',
    }),
  );
  assert.equal(flowkit('start', 'fix', '--config', config).status, 0);
  fs.writeFileSync(path.join(root, 'sum.test.js'), "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');
  assert.equal(flowkit('verify').status, 0);
  const calls = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map(line => JSON.parse(line))
      : [];
  return {root, flowkit, calls};
}
const ADVERSARIAL = /assume (the|this) change is wrong/i;

test('when the other runtime is unavailable, the fallback runs an adversarial review and says what it is', () => {
  const p = project({codex: {exit: 3, stderr: 'usage limit reached'}});
  const result = p.flowkit('review', '--by', 'codex', '--fallback', 'claude');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    p.calls().map(call => call.bin),
    ['codex', 'claude'],
  );
  assert.match(p.calls()[1].prompt, ADVERSARIAL);
  assert.doesNotMatch(p.calls()[0].prompt, ADVERSARIAL, 'the first choice got the standard review');

  assert.equal(result.json.by, 'claude');
  assert.equal(result.json.mode, 'adversarial');
  assert.equal(result.json.fallbackFrom.by, 'codex');
  assert.match(result.json.fallbackFrom.reason, /usage limit reached/);
  // Nobody should read this as the cross-model review it is standing in for.
  assert.match(result.stderr, /fallback/i);
  assert.match(result.stderr, /codex.*unavailable|unavailable.*codex/is);
  assert.match(result.stderr, /weaker|not a cross-model review/i);
  const status = p.flowkit('status').json.review;
  assert.equal(status.mode, 'adversarial');
  assert.equal(status.fallback, true);
});

test('an available first choice is used as is, and no fallback runs', () => {
  const p = project();
  const result = p.flowkit('review', '--by', 'codex', '--fallback', 'claude');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    p.calls().map(call => call.bin),
    ['codex'],
  );
  assert.equal(result.json.mode, 'standard');
  assert.equal(result.json.fallbackFrom, undefined);
  assert.equal(p.flowkit('status').json.review.fallback, false);
});

test('--adversarial is a stance any reviewer can take, and it reports the claims it attacked', () => {
  const p = project({
    codex: {findings: [], checked: ['B1: sum adds its operands', 'test asserts sum(2,3) is 5']},
  });
  const result = p.flowkit('review', '--by', 'codex', '--adversarial');
  assert.equal(result.status, 0, result.stderr);
  assert.match(p.calls()[0].prompt, ADVERSARIAL);
  assert.match(p.calls()[0].prompt, /every claim/i);
  assert.equal(result.json.mode, 'adversarial');
  assert.deepEqual(result.json.checked, ['B1: sum adds its operands', 'test asserts sum(2,3) is 5']);
  assert.match(result.stderr, /2 claims? checked/i);
});

test('when the fallback is unavailable too, the review fails and names both', () => {
  const p = project({codex: {exit: 3, stderr: 'usage limit'}, claude: {exit: 1, stderr: 'not logged in'}});
  const result = p.flowkit('review', '--by', 'codex', '--fallback', 'claude');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /codex[\s\S]*usage limit/);
  assert.match(result.stderr, /claude[\s\S]*not logged in/);
  assert.equal(p.flowkit('status').json.review, null);
});

test('project defaults name the reviewer and its fallback, and a fallback review satisfies a required review', () => {
  const p = project({
    codex: {exit: 3, stderr: 'down'},
    policy: {reviewer: 'codex', reviewerFallback: 'claude', review: 'required'},
  });
  assert.equal(p.flowkit('gate').status, 2);
  const result = p.flowkit('review');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.json.by, 'claude');
  assert.equal(p.flowkit('gate').status, 0);
});

test('a fallback that is the same as the first choice is rejected before anything runs', () => {
  const p = project();
  const result = p.flowkit('review', '--by', 'codex', '--fallback', 'codex');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /fallback/i);
  assert.deepEqual(p.calls(), []);
});

// Findings from the adversarial review of this feature, each reproduced before being fixed.

test('a fallback that only comes from project defaults never blocks an explicit --by', () => {
  // flowkit.json is shared by both runtimes; when Codex wrote the change it reviews with Claude.
  const p = project({policy: {reviewer: 'codex', reviewerFallback: 'claude'}});
  const result = p.flowkit('review', '--by', 'claude');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.json.by, 'claude');
  assert.equal(result.json.mode, 'standard');
  assert.deepEqual(
    p.calls().map(call => call.bin),
    ['claude'],
  );
});

test('a reviewer that answered is never replaced: a malformed answer fails, its findings are not traded for a clean fallback', () => {
  const critical = {severity: 'critical', file: 'sum.js', behaviour: 'B1', description: 'x', scenario: 'y'};
  const p = project({codex: {findings: [critical]}, policy: {review: 'required'}});
  const result = p.flowkit('review', '--by', 'codex', '--fallback', 'claude');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /malformed/i);
  assert.deepEqual(
    p.calls().map(call => call.bin),
    ['codex'],
    'the fallback must not run',
  );
  assert.equal(p.flowkit('gate').status, 2, 'no clean review was recorded');
  // The reviewers are told which severities exist, so a conforming answer cannot be malformed;
  // the CLI enforces the schema itself, so the prompt names them rather than pasting it.
  assert.match(p.calls()[0].prompt, /severity \(high, medium or low\)/);
  assert.doesNotMatch(p.calls()[0].prompt, /"enum"/);
  // A CLI that returns free text instead of structured output still needs the top-level shape.
  assert.match(p.calls()[0].prompt, /"status": "complete"/);
});

test('an adversarial review that reports no examined claims did not look, and is not a review', () => {
  const p = project({
    codex: {exit: 3, stderr: 'down'},
    claude: {findings: [], checked: []},
    policy: {reviewer: 'codex', reviewerFallback: 'claude', review: 'required'},
  });
  const result = p.flowkit('review');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /checked|claims/i);
  assert.equal(p.flowkit('gate').status, 2);
});

test('time spent on a reviewer that turned out unavailable is still accounted for', () => {
  const p = project({codex: {exit: 3, stderr: 'down'}});
  const before = p.flowkit('status').json.attempts;
  assert.equal(p.flowkit('review', '--by', 'codex', '--fallback', 'claude').status, 0);
  const store = spawnSync('git', ['rev-parse', '--git-path', 'flowkit/fix/history.jsonl'], {
    cwd: p.root,
    encoding: 'utf8',
  });
  const history = fs
    .readFileSync(path.resolve(p.root, store.stdout.trim()), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line));
  const reviews = history.filter(entry => entry.review);
  assert.deepEqual(
    reviews.map(entry => [entry.review, Boolean(entry.unavailable)]),
    [
      ['codex', true],
      ['claude', false],
    ],
  );
  assert.equal(typeof reviews[0].totalMs, 'number');
  assert.equal(p.flowkit('status').json.attempts, before + 2);
});
