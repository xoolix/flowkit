const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// Real project, real Git, real flowkit; only the reviewer CLIs are faked, at the executable
// boundary, and they log the argv they were launched with. `down` names a runtime that is
// unavailable, to reach the fallback.
function project({policy = {}, down} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-review-model-')));
  dirs.push(base);
  const root = path.join(base, 'repo'),
    tools = path.join(base, 'tools'),
    log = path.join(base, 'calls.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  const git = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd: root, encoding: 'utf8'});
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  fs.writeFileSync(path.join(root, 'flowkit.json'), JSON.stringify(policy));

  const body = `
const fs=require('fs');const bin=require('path').basename(process.argv[1]);
fs.appendFileSync(process.env.FAKE_REVIEWER_LOG,JSON.stringify({bin,argv:process.argv.slice(2,-1)})+'\\n');
if(bin===${JSON.stringify(down)}){console.error('usage limit');process.exit(3);}
const answer={status:'complete',checked:['B1'],findings:[]};
if(bin==='codex')console.log(JSON.stringify({item:{type:'agent_message',text:JSON.stringify(answer)}}));
else console.log(JSON.stringify({type:'result',is_error:false,structured_output:answer}));
`;
  for (const name of ['codex', 'claude']) {
    fs.writeFileSync(path.join(tools, name), '#!/usr/bin/env node\n' + body);
    fs.chmodSync(path.join(tools, name), 0o755);
  }
  // The session running these tests would otherwise decide who reviews.
  const {NODE_TEST_CONTEXT, CLAUDECODE, CODEX_SESSION_ID, CODEX_THREAD_ID, ...inherited} = process.env;
  const env = {...inherited, PATH: tools + path.delimiter + process.env.PATH, FAKE_REVIEWER_LOG: log};
  const flowkit = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  const configFile = path.join(base, 'run.json');
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      contractText: 'B1: sum adds its operands',
      tests: ['sum.test.js'],
      testCmd: [process.execPath, 'sum.test.js'],
    }),
  );
  const start = () => flowkit('start', 'fix', '--config', configFile);
  const verified = () => {
    assert.equal(start().status, 0);
    fs.writeFileSync(path.join(root, 'sum.test.js'), "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
    fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');
    const verdict = flowkit('verify');
    assert.equal(verdict.status, 0, verdict.stderr);
  };
  const calls = () =>
    fs
      .readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line));
  const history = reviewFile =>
    fs
      .readFileSync(path.join(path.dirname(reviewFile), 'history.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
      .filter(entry => entry.review);
  return {flowkit, start, verified, calls, history};
}

const after = (argv, flag) => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
const codexEffort = argv =>
  argv
    .filter((arg, i) => argv[i - 1] === '-c')
    .map(arg => arg.match(/^model_reasoning_effort="(.*)"$/)?.[1])
    .find(Boolean);

// B1
for (const [key, value] of [
  ['reviewModel', 'opus'],
  ['reviewModel', {claude: ''}],
  ['reviewModel', {gemini: 'pro'}],
  ['reviewEffort', {codex: 3}],
  ['reviewEffort', ['high']],
])
  test(`${key} ${JSON.stringify(value)} is rejected when the run starts`, () => {
    const p = project({policy: {[key]: value}});
    const result = p.start();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, new RegExp(key));
  });

test('a model and effort per runtime are accepted', () => {
  const p = project({
    policy: {reviewModel: {claude: 'opus', codex: 'gpt-5.5'}, reviewEffort: {claude: 'high'}},
  });
  assert.equal(p.start().status, 0, p.start().stderr);
});

// B2, B4
test('codex reviews on the model and effort pinned for codex, and the record says so', () => {
  const p = project({
    policy: {reviewModel: {codex: 'gpt-5.5', claude: 'opus'}, reviewEffort: {codex: 'medium'}},
  });
  p.verified();
  const result = p.flowkit('review', '--by', 'codex');
  assert.equal(result.status, 0, result.stderr);
  const [call] = p.calls();
  assert.equal(call.bin, 'codex');
  assert.equal(after(call.argv, '-m'), 'gpt-5.5');
  assert.equal(codexEffort(call.argv), 'medium');
  assert.equal(result.json.model, 'gpt-5.5');
  assert.equal(result.json.effort, 'medium');
  const stored = JSON.parse(fs.readFileSync(result.json.reviewFile, 'utf8'));
  assert.equal(stored.model, 'gpt-5.5');
  assert.equal(stored.effort, 'medium');
  const [attempt] = p.history(result.json.reviewFile);
  assert.equal(attempt.model, 'gpt-5.5');
  assert.equal(attempt.effort, 'medium');
  assert.match(result.stderr, /gpt-5\.5/);
  assert.match(result.stderr, /effort medium/);
});

test('claude reviews on the model and effort pinned for claude', () => {
  const p = project({policy: {reviewModel: {claude: 'opus'}, reviewEffort: {claude: 'medium'}}});
  p.verified();
  const result = p.flowkit('review', '--by', 'claude');
  assert.equal(result.status, 0, result.stderr);
  const [call] = p.calls();
  assert.equal(after(call.argv, '--model'), 'opus');
  assert.equal(after(call.argv, '--effort'), 'medium');
});

test('with nothing pinned, a standard review passes no model or effort and says so', () => {
  const p = project();
  p.verified();
  const result = p.flowkit('review', '--by', 'codex');
  assert.equal(result.status, 0, result.stderr);
  const [call] = p.calls();
  assert.equal(after(call.argv, '-m'), undefined);
  assert.equal(codexEffort(call.argv), undefined);
  assert.equal(result.json.model, null);
  assert.equal(result.json.effort, null);
  assert.match(result.stderr, /model: CLI default/);
});

// B3
test('an adversarial review runs at effort high when nothing is pinned', () => {
  const p = project();
  p.verified();
  const result = p.flowkit('review', '--by', 'claude', '--adversarial');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(after(p.calls()[0].argv, '--effort'), 'high');
  assert.equal(result.json.effort, 'high');
});

test('an adversarial review raises a lower pinned effort to high, and keeps a higher one', () => {
  const low = project({policy: {reviewEffort: {codex: 'low'}}});
  low.verified();
  assert.equal(low.flowkit('review', '--by', 'codex', '--adversarial').status, 0);
  assert.equal(codexEffort(low.calls()[0].argv), 'high');

  const max = project({policy: {reviewEffort: {claude: 'max'}}});
  max.verified();
  assert.equal(max.flowkit('review', '--by', 'claude', '--adversarial').status, 0);
  assert.equal(after(max.calls()[0].argv, '--effort'), 'max');
});

test('a change touching a critical path is reviewed at effort high', () => {
  const p = project({policy: {criticalPaths: ['sum.js'], reviewEffort: {codex: 'medium'}}});
  p.verified();
  const result = p.flowkit('review', '--by', 'codex');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.json.mode, 'standard');
  assert.equal(codexEffort(p.calls()[0].argv), 'high');
});

test('the fallback runs on its own model at effort high, and each attempt records its own', () => {
  const p = project({
    down: 'codex',
    policy: {reviewModel: {codex: 'gpt-5.5', claude: 'sonnet'}, reviewEffort: {codex: 'medium'}},
  });
  p.verified();
  const result = p.flowkit('review', '--by', 'codex', '--fallback', 'claude');
  assert.equal(result.status, 0, result.stderr);
  const [first, second] = p.calls();
  assert.equal(after(first.argv, '-m'), 'gpt-5.5');
  assert.equal(after(second.argv, '--model'), 'sonnet');
  assert.equal(after(second.argv, '--effort'), 'high');
  assert.equal(result.json.model, 'sonnet');
  assert.equal(result.json.effort, 'high');
  const attempts = p.history(result.json.reviewFile);
  assert.deepEqual(
    attempts.map(a => [a.review, a.model, a.effort]),
    [
      ['codex', 'gpt-5.5', 'medium'],
      ['claude', 'sonnet', 'high'],
    ],
  );
});

// B5
test('the commit trailer names the model and effort that reviewed', () => {
  const pinned = project({policy: {reviewModel: {claude: 'opus'}}});
  pinned.verified();
  assert.equal(pinned.flowkit('review', '--by', 'claude', '--adversarial').status, 0);
  assert.match(
    pinned.flowkit('commit-message').stdout,
    /^Reviewed-by-Model: claude\/opus \(adversarial, effort high\)$/m,
  );

  const unpinned = project();
  unpinned.verified();
  assert.equal(unpinned.flowkit('review', '--by', 'codex').status, 0);
  assert.match(
    unpinned.flowkit('commit-message').stdout,
    /^Reviewed-by-Model: codex\/default \(standard\)$/m,
  );
});
