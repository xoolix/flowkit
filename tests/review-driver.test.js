const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {driver} = require('../lib/review');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// The same repository is worked on from Codex one day and Claude the next, so a `reviewer`
// stored in flowkit.json is wrong half the time — and wrong means a model reviewing its own
// work in conformance stance. Who reviews follows the session's own marker instead.
test('the driving runtime is read from the session markers each CLI exports', () => {
  assert.equal(driver({CLAUDECODE: '1'}), 'claude');
  assert.equal(driver({CODEX_SESSION_ID: 'abc'}), 'codex');
  assert.equal(driver({CODEX_THREAD_ID: 'abc'}), 'codex');
  // A companion plugin inside another session is not the driver.
  assert.equal(driver({CLAUDECODE: '1', CODEX_COMPANION_SESSION_ID: 'x'}), 'claude');
  // Nothing to go on, or one runtime started from inside the other: say nothing.
  assert.equal(driver({}), null);
  assert.equal(driver({CLAUDECODE: '1', CODEX_SESSION_ID: 'abc'}), null);
  // OpenCode exports its session id to every command it runs. Started from inside a Claude
  // or Codex session it inherits their marker too, and then nothing is said either.
  assert.equal(driver({OPENCODE: '1', OPENCODE_SESSION_ID: 'ses_x'}), 'opencode');
  assert.equal(driver({OPENCODE_SESSION_ID: 'ses_x', CLAUDECODE: '1'}), null);
});

function project({policy} = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-driver-')));
  dirs.push(base);
  const root = path.join(base, 'repo'),
    tools = path.join(base, 'tools'),
    log = path.join(base, 'calls.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  spawnSync('git', ['init', '-q'], {cwd: root});
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');
  fs.writeFileSync(path.join(root, 'sum.test.js'), 'require("./sum.js");\n');
  if (policy) fs.writeFileSync(path.join(root, 'flowkit.json'), JSON.stringify(policy));
  for (const name of ['codex', 'claude']) {
    fs.writeFileSync(
      path.join(tools, name),
      `#!/usr/bin/env node
const fs=require('fs');
fs.appendFileSync(process.env.FAKE_LOG,JSON.stringify({bin:${JSON.stringify(name)},prompt:process.argv.at(-1)})+'\\n');
const answer=JSON.stringify({status:'complete',checked:['B1'],findings:[]});
if(${JSON.stringify(name)}==='codex')console.log(JSON.stringify({item:{type:'agent_message',text:answer}}));
else console.log(JSON.stringify({type:'result',is_error:false,structured_output:JSON.parse(answer)}));
`,
    );
    fs.chmodSync(path.join(tools, name), 0o755);
  }
  // The driver markers of the session running these tests must not leak in: each case sets
  // the one it is about.
  const {
    NODE_TEST_CONTEXT,
    CLAUDECODE,
    CODEX_SESSION_ID,
    CODEX_THREAD_ID,
    OPENCODE_SESSION_ID,
    ...inherited
  } = process.env;
  const base_env = {...inherited, PATH: tools + path.delimiter + process.env.PATH, FAKE_LOG: log};
  const flowkit = (env, ...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      env: {...base_env, ...env},
    });
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  const config = path.join(base, 'run.json');
  fs.writeFileSync(
    config,
    JSON.stringify({tests: [], testCmd: ['true'], scope: ['sum.js'], contractText: '- B1: sum adds'}),
  );
  const started = (env = {}) => {
    flowkit(env, 'start', 'r1', '--config', config);
    return flowkit(env, 'verify');
  };
  return {
    root,
    flowkit,
    started,
    calls: () => fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse),
  };
}

test('with no --by, the reviewer is the runtime that is not driving', () => {
  const p = project();
  assert.equal(p.started({CODEX_SESSION_ID: 'x'}).json.ok, true);
  const record = p.flowkit({CODEX_SESSION_ID: 'x'}, 'review').json;
  assert.equal(record.by, 'claude', 'Codex is driving, so Claude reviews');
  assert.equal(record.driver, 'codex');
  assert.equal(record.mode, 'standard', 'a cross-family review reads for conformance');
  assert.equal(record.sameFamily, undefined);
  assert.deepEqual(
    p.calls().map(call => call.bin),
    ['claude'],
  );
});

test('a project default that contradicts the session does not win', () => {
  const p = project({policy: {reviewer: 'codex', reviewerFallback: 'claude'}});
  p.started({CODEX_SESSION_ID: 'x'});
  const record = p.flowkit({CODEX_SESSION_ID: 'x'}, 'review').json;
  assert.equal(record.by, 'claude', 'the stored reviewer is the one that wrote the code');
});

test('asking for your own family is allowed but always adversarial, and said out loud', () => {
  const p = project();
  p.started({CODEX_SESSION_ID: 'x'});
  const result = p.flowkit({CODEX_SESSION_ID: 'x'}, 'review', '--by', 'codex');
  assert.equal(result.json.by, 'codex');
  assert.equal(result.json.mode, 'adversarial');
  assert.equal(result.json.sameFamily, true);
  assert.match(result.stderr, /SAME-FAMILY review/);
  assert.match(result.stderr, /blind spots/);
});

test('with no marker at all, the project default still decides', () => {
  const p = project({policy: {reviewer: 'claude'}});
  p.started();
  assert.equal(p.flowkit({}, 'review').json.by, 'claude');
});

// OpenCode runs whatever model its user configured, so being driven by it says nothing about
// which family wrote the change: the project default decides, and nothing is called
// same-family on a guess.
test('driven by OpenCode, the project default reviews, and the record says who drove', () => {
  const p = project({policy: {reviewer: 'codex', reviewerFallback: 'claude'}});
  const opencode = {OPENCODE: '1', OPENCODE_SESSION_ID: 'ses_x'};
  assert.equal(p.started(opencode).json.ok, true);
  const record = p.flowkit(opencode, 'review').json;
  assert.equal(record.by, 'codex');
  assert.equal(record.driver, 'opencode');
  assert.equal(record.mode, 'standard');
  assert.equal(record.sameFamily, undefined);
  assert.deepEqual(
    p.calls().map(call => call.bin),
    ['codex'],
  );
});
