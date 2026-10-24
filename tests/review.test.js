const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

const finding = {
  severity: 'high',
  file: 'sum.js',
  behaviour: 'B1',
  description: 'Negative operands are not handled',
  scenario: 'sum(-2, -3) returns 5 instead of -5',
};

// Real project, real Git, real flowkit. Only the other model is faked, at the
// executable boundary, in a tools directory outside the project so it is not part of
// the candidate.
function project({
  reviewer = {findings: [finding]},
  policy,
  recorded = {contract: 'work/fix/feature.md'},
} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-review-')));
  dirs.push(base);
  const root = path.join(base, 'repo'),
    tools = path.join(base, 'tools'),
    log = path.join(base, 'reviewer-calls.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  fs.mkdirSync(path.join(root, 'work/fix'), {recursive: true});
  fs.writeFileSync(path.join(root, 'work/fix/feature.md'), '# Fix sum\n- B1: sum adds its operands\n');
  if (policy) fs.writeFileSync(path.join(root, 'flowkit.json'), JSON.stringify(policy));

  const body = `
const fs=require('fs');const prompt=process.argv.at(-1);
fs.appendFileSync(process.env.FAKE_REVIEWER_LOG,JSON.stringify({bin:require('path').basename(process.argv[1]),argv:process.argv.slice(2,-1),prompt,cwd:process.cwd()})+'\\n');
const behaviour=${JSON.stringify(reviewer)};
if(behaviour.edit)fs.writeFileSync('sum.js','tampered\\n');
if(behaviour.exit)process.exit(behaviour.exit);
const answer=behaviour.raw!==undefined?behaviour.raw:JSON.stringify({status:'complete',findings:behaviour.findings});
if(require('path').basename(process.argv[1])==='codex')console.log(JSON.stringify({item:{type:'agent_message',text:answer}}));
else{console.log(JSON.stringify({type:'system'}));console.log(JSON.stringify({type:'result',is_error:false,structured_output:JSON.parse(answer)}));}
`;
  for (const name of ['codex', 'claude']) {
    fs.writeFileSync(path.join(tools, name), '#!/usr/bin/env node\n' + body);
    fs.chmodSync(path.join(tools, name), 0o755);
  }
  // The markers of the session running these tests would decide who reviews; these cases
  // are about the other inputs, so they are stripped.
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
  const config = path.join(base, 'run.json');
  fs.writeFileSync(
    config,
    JSON.stringify({
      tests: ['sum.test.js'],
      testCmd: [process.execPath, 'sum.test.js'],
      ...recorded,
    }),
  );
  const change = () => {
    assert.equal(flowkit('start', 'fix', '--config', config).status, 0);
    fs.writeFileSync(path.join(root, 'sum.test.js'), "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
    fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');
  };
  const calls = () =>
    fs.existsSync(log)
      ? fs
          .readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map(line => JSON.parse(line))
      : [];
  return {root, flowkit, change, calls};
}

test('only a verified candidate can be reviewed', () => {
  const p = project();
  p.change();
  const result = p.flowkit('review', '--by', 'codex');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /verify/i);
  assert.deepEqual(p.calls(), []);
});

test('the other runtime reviews the verified diff read-only and its findings are recorded against that candidate', () => {
  const p = project();
  p.change();
  const verdict = p.flowkit('verify');
  assert.equal(verdict.status, 0, verdict.stderr);

  const result = p.flowkit('review', '--by', 'codex');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.json.findings, [finding]);
  assert.equal(result.json.by, 'codex');
  assert.equal(result.json.candidate, verdict.json.candidate);
  assert.match(result.stderr, /high.*sum\.js.*B1/s);

  const [call] = p.calls();
  assert.equal(call.bin, 'codex');
  assert.equal(call.cwd, p.root);
  assert.equal(call.argv[call.argv.indexOf('--sandbox') + 1], 'read-only');
  // The reviewer gets the contract and the diff, never the author's account of the work.
  assert.match(call.prompt, /work\/fix\/feature\.md/);
  const diffFile = call.prompt.match(/(\/\S+\.patch)/)[1];
  const diff = fs.readFileSync(diffFile, 'utf8');
  assert.match(diff, /-exports\.sum = \(a, b\) => a - b;/);
  assert.match(diff, /\+exports\.sum = \(a, b\) => a \+ b;/);

  const stored = JSON.parse(fs.readFileSync(result.json.reviewFile, 'utf8'));
  assert.deepEqual(stored.findings, [finding]);
  assert.equal(p.flowkit('status').json.review.findings, 1);
  assert.equal(p.flowkit('status').json.review.current, true);
});

// Size S records its contract as text in the run config: there is no document to point at.
// That is also the case where the contract is nearly all there is to review against — one
// behaviour and its Unchanged lines — so sending none leaves the reviewer inferring the
// intent from the very diff it is checking.
test('a contract recorded as text reaches the reviewer, like one recorded as a file', () => {
  const contractText = 'B1: sum adds its operands.\nUnchanged: sum(0, 0) is 0.';
  const p = project({recorded: {contractText}});
  p.change();
  assert.equal(p.flowkit('verify').status, 0);

  assert.equal(p.flowkit('review', '--by', 'codex').status, 0);

  const [call] = p.calls();
  assert.ok(call.prompt.includes(contractText), call.prompt.split('\n').slice(0, 3).join('\n'));
  assert.doesNotMatch(call.prompt, /none was recorded/);
});

test('claude as the reviewer is limited to read tools and its structured output is parsed', () => {
  const p = project({reviewer: {findings: []}});
  p.change();
  assert.equal(p.flowkit('verify').status, 0);
  const result = p.flowkit('review', '--by', 'claude');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.json.findings, []);
  assert.match(result.stderr, /no findings/i);
  const [call] = p.calls();
  assert.equal(call.bin, 'claude');
  assert.equal(call.argv[call.argv.indexOf('--tools') + 1], 'Read,Glob,Grep');
});

test('an unavailable or malformed review is an error, never an empty pass', () => {
  for (const reviewer of [
    {exit: 3},
    {raw: '{"status":"complete","findings":[{"severity":"blocker"}]}'},
    {raw: 'not json'},
  ]) {
    const p = project({reviewer});
    p.change();
    assert.equal(p.flowkit('verify').status, 0);
    const result = p.flowkit('review', '--by', 'codex');
    assert.equal(result.status, 1, JSON.stringify(reviewer));
    assert.match(result.stderr, /unavailable|malformed/i);
    assert.equal(p.flowkit('status').json.review, null);
  }
});

test('a reviewer that edits the project invalidates the review', () => {
  const p = project({reviewer: {findings: [], edit: true}});
  p.change();
  assert.equal(p.flowkit('verify').status, 0);
  const result = p.flowkit('review', '--by', 'codex');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /changed the project/i);
});

test('project policy makes the commit gate wait for a cross-review', () => {
  for (const policy of [{review: 'required'}, {criticalPaths: ['sum.js']}]) {
    const p = project({policy, reviewer: {findings: []}});
    p.change();
    assert.equal(p.flowkit('verify').status, 0);
    const blocked = p.flowkit('gate');
    assert.equal(blocked.status, 2, JSON.stringify(policy));
    assert.match(blocked.stderr, /flowkit review/);
    assert.equal(p.flowkit('review', '--by', 'codex').status, 0);
    assert.equal(p.flowkit('gate').status, 0);
  }
  const free = project({policy: {criticalPaths: ['auth/']}});
  free.change();
  assert.equal(free.flowkit('verify').status, 0);
  assert.equal(free.flowkit('gate').status, 0, 'no critical path touched, no review required');
});

test('a required review must be of the candidate being shipped, not of an earlier one', () => {
  const p = project({policy: {review: 'required'}, reviewer: {findings: []}});
  p.change();
  assert.equal(p.flowkit('verify').status, 0);
  assert.equal(p.flowkit('review', '--by', 'codex').status, 0);
  assert.equal(p.flowkit('gate').status, 0);
  // A fix after the review is new code nobody else has read.
  fs.writeFileSync(path.join(p.root, 'sum.js'), 'exports.sum = (a, b) => b + a;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const stale = p.flowkit('gate');
  assert.equal(stale.status, 2);
  assert.match(stale.stderr, /changed since.*review/i);
  assert.equal(p.flowkit('review', '--by', 'codex').status, 0);
  assert.equal(p.flowkit('gate').status, 0);
});

test('the default reviewer comes from project config when --by is omitted', () => {
  const p = project({policy: {reviewer: 'claude'}, reviewer: {findings: []}});
  p.change();
  assert.equal(p.flowkit('verify').status, 0);
  assert.equal(p.flowkit('review').json.by, 'claude');
  const none = project();
  none.change();
  assert.equal(none.flowkit('verify').status, 0);
  assert.match(none.flowkit('review').stderr, /--by codex\|claude/);
});
