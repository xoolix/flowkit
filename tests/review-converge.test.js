const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// The fake reviewer answers from a queue file, one JSON findings array per line, so a
// test can script a whole loop: round 1 returns line 1, round 2 line 2, and so on.
function project({rounds, policy = {}}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-conv-')));
  dirs.push(base);
  const root = path.join(base, 'repo'),
    tools = path.join(base, 'tools'),
    queue = path.join(base, 'queue.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  fs.writeFileSync(queue, rounds.map(findings => JSON.stringify(findings)).join('\n') + '\n');
  fs.writeFileSync(
    path.join(tools, 'codex'),
    `#!/usr/bin/env node
const fs=require('fs');const q=process.env.QUEUE;const lines=fs.readFileSync(q,'utf8').split('\\n').filter(Boolean);
const findings=JSON.parse(lines.shift());fs.writeFileSync(q,lines.join('\\n')+'\\n');
console.log(JSON.stringify({item:{type:'agent_message',text:JSON.stringify({status:'complete',checked:['B1'],findings})}}));
`,
  );
  fs.chmodSync(path.join(tools, 'codex'), 0o755);
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  fs.writeFileSync(path.join(root, 'flowkit.json'), JSON.stringify({reviewer: 'codex', ...policy}));
  // The markers of the session running these tests would decide who reviews; these cases
  // are about the other inputs, so they are stripped.
  const {NODE_TEST_CONTEXT, CLAUDECODE, CODEX_SESSION_ID, CODEX_THREAD_ID, ...inherited} = process.env;
  const env = {...inherited, PATH: tools + path.delimiter + process.env.PATH, QUEUE: queue};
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
    JSON.stringify({tests: ['sum.test.js'], testCmd: [process.execPath, 'sum.test.js']}),
  );
  assert.equal(flowkit('start', 'fix', '--config', config).status, 0);
  fs.writeFileSync(path.join(root, 'sum.test.js'), "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
  const edit = text => fs.writeFileSync(path.join(root, 'sum.js'), text);
  edit('exports.sum = (a, b) => a + b;\n');
  return {flowkit, edit};
}
const finding = (severity, n = 1) => ({
  severity,
  file: 'sum.js',
  behaviour: 'B1',
  description: `issue ${n}`,
  scenario: `input ${n}`,
});

test('a review with only low findings, or none, tells the author to stop re-reviewing', () => {
  const p = project({rounds: [[finding('low')], []]});
  assert.equal(p.flowkit('verify').status, 0);
  const first = p.flowkit('review');
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.json.round, 1);
  assert.equal(first.json.converged, true);
  assert.match(first.stderr, /converged|no further review/i);
  assert.equal(p.flowkit('gate').status, 0);
});

test('high or medium findings keep the loop open until a later round has none', () => {
  const p = project({rounds: [[finding('high'), finding('low', 2)], [finding('medium')], [finding('low')]]});
  assert.equal(p.flowkit('verify').status, 0);
  const r1 = p.flowkit('review');
  assert.equal(r1.json.converged, false);
  assert.match(r1.stderr, /1 high.*fix.*review again|review again/is);
  p.edit('exports.sum = (a, b) => a + b + 0;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const r2 = p.flowkit('review');
  assert.equal(r2.json.round, 2);
  assert.equal(r2.json.converged, false);
  p.edit('exports.sum = (a, b) => b + a;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const r3 = p.flowkit('review');
  assert.equal(r3.json.round, 3);
  assert.equal(r3.json.converged, true);
});

test('the same finding coming back unchanged is called out as stuck, not fixed', () => {
  const same = finding('medium', 7);
  const p = project({rounds: [[same], [same]]});
  assert.equal(p.flowkit('verify').status, 0);
  p.flowkit('review');
  p.edit('exports.sum = (a, b) => a + b + 0;\n');
  assert.equal(p.flowkit('verify').status, 0);
  const r2 = p.flowkit('review');
  assert.equal(r2.status, 0, r2.stderr);
  assert.deepEqual(r2.json.repeated, [0]);
  assert.match(r2.stderr, /repeated|same finding|stuck/i);
  assert.match(r2.stderr, /user/i);
});

const reviewRounds = (p, n) =>
  ['a + b', 'b + a', 'a + b + 0', '0 + a + b'].slice(0, n).map(code => {
    p.edit(`exports.sum = (a, b) => ${code};\n`);
    assert.equal(p.flowkit('verify').status, 0);
    const r = p.flowkit('review');
    assert.equal(r.status, 0, r.stderr);
    return r;
  });
const escalates = /round \d+ reached this project's cap of \d+: stop re-reviewing and escalate/;

test('the round that reaches the cap without converging says to stop and escalate, not to review again', () => {
  const p = project({rounds: [[finding('high', 1)], [finding('high', 2)]], policy: {reviewRounds: 2}});
  const [r1, r2] = reviewRounds(p, 2);
  assert.doesNotMatch(r1.stderr, escalates);
  assert.equal(r2.json.round, 2);
  assert.equal(r2.json.roundCap, 2);
  assert.match(r2.stderr, escalates);
  assert.doesNotMatch(r2.stderr, /review again/);
});

test('with no reviewRounds the cap is 3', () => {
  const p = project({rounds: [1, 2, 3].map(n => [finding('medium', n)])});
  const [r1, r2, r3] = reviewRounds(p, 3);
  assert.equal(r1.json.roundCap, 3);
  assert.doesNotMatch(r2.stderr, escalates);
  assert.match(r3.stderr, /cap of 3/);
});

test('a round that converges at the cap says it converged', () => {
  const p = project({rounds: [[finding('high', 1)], []], policy: {reviewRounds: 2}});
  const [, r2] = reviewRounds(p, 2);
  assert.equal(r2.json.converged, true);
  assert.doesNotMatch(r2.stderr, escalates);
  assert.match(r2.stderr, /converged in round 2/);
});
