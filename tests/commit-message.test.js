const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

function project(config = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-msg-')));
  dirs.push(base);
  const root = path.join(base, 'repo'),
    tools = path.join(base, 'tools');
  fs.mkdirSync(root);
  fs.mkdirSync(tools);
  const git = (...args) =>
    spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd: root, encoding: 'utf8'});
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a - b;\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  // A reviewer that is down for codex and answers for claude, to exercise the fallback wording.
  fs.writeFileSync(path.join(tools, 'codex'), '#!/bin/sh\necho "usage limit" >&2\nexit 3\n');
  fs.writeFileSync(
    path.join(tools, 'claude'),
    `#!/usr/bin/env node\nconsole.log(JSON.stringify({type:'result',is_error:false,structured_output:{status:'complete',checked:['B1'],findings:[]}}));\n`,
  );
  for (const name of ['codex', 'claude']) fs.chmodSync(path.join(tools, name), 0o755);
  const {NODE_TEST_CONTEXT, ...inherited} = process.env;
  const env = {...inherited, PATH: tools + path.delimiter + process.env.PATH};
  const flowkit = (...args) =>
    spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
  const configFile = path.join(base, 'run.json');
  fs.writeFileSync(
    configFile,
    JSON.stringify({
      tests: ['sum.test.js'],
      testCmd: [process.execPath, 'sum.test.js'],
      regress: [[process.execPath, '-e', '0']],
      ...config,
    }),
  );
  assert.equal(flowkit('start', 'fix-sum', '--config', configFile).status, 0);
  fs.writeFileSync(path.join(root, 'sum.test.js'), "if(require('./sum').sum(2,3)!==5)process.exit(1)\n");
  fs.writeFileSync(path.join(root, 'sum.js'), 'exports.sum = (a, b) => a + b;\n');
  return {root, git, flowkit};
}
const contractText = 'Change: sum adds its operands\nProves it: sum(2,3) is 5\nUnchanged: the export name';

test('the block carries the contract recorded before the change and what was executed, as a message git can parse', () => {
  const p = project({contractText});
  const verdict = JSON.parse(p.flowkit('verify').stdout.trim().split('\n').at(-1));
  const result = p.flowkit('commit-message');
  assert.equal(result.status, 0, result.stderr);
  const block = result.stdout;
  // The small-change contract no longer lives only in the chat.
  for (const line of contractText.split('\n')) assert.ok(block.includes(line), line);
  assert.match(block, /before the change/i);
  assert.match(block, /fail(ed)? on the baseline/i);
  assert.match(block, /sum\.test\.js/);
  assert.match(block, /regressions?:.*-e 0/is);

  // An agent writes the subject and the why in the repository's own style, then appends this.
  const message = 'fix: sum adds its operands\n\nIt subtracted.\n\n' + block;
  p.git('add', '-A');
  assert.equal(p.git('commit', '-qm', message).status, 0);
  const trailers = p.git('log', '-1', '--format=%(trailers:only,unfold)').stdout;
  assert.match(trailers, /^Verified-Tree: [0-9a-f]{40}$/m);
  assert.match(trailers, /^Flowkit-Run: fix-sum$/m);
  // The trailer is a claim anyone with the repository can check.
  const committedTree = p.git('rev-parse', 'HEAD^{tree}').stdout.trim();
  assert.equal(trailers.match(/^Verified-Tree: (\w+)$/m)[1], committedTree);
  assert.equal(committedTree, verdict.candidate);
});

test('work without new tests says that nothing proved red before green', () => {
  const p = project({tests: [], testCmd: [process.execPath, '-e', '0']});
  assert.equal(p.flowkit('verify').status, 0);
  const block = p.flowkit('commit-message').stdout;
  assert.match(block, /no new tests/i);
  assert.doesNotMatch(block, /fail(ed)? on the baseline/i);
  assert.doesNotMatch(block, /Contract/);
});

test('a cross-review is named with its reviewer, its findings, and whether it was only a fallback', () => {
  const p = project({reviewer: 'codex', reviewerFallback: 'claude'});
  assert.equal(p.flowkit('verify').status, 0);
  assert.equal(p.flowkit('review').status, 0);
  const result = p.flowkit('commit-message');
  assert.match(result.stdout, /claude/);
  assert.match(result.stdout, /adversarial/i);
  assert.match(result.stdout, /fallback/i);
  assert.match(result.stdout, /0 findings|no findings/i);
  assert.match(result.stdout, /^Reviewed-by-Model: claude\/default \(adversarial, fallback, effort high\)$/m);
});

test('there is no block for work that is not verified as it stands', () => {
  const p = project();
  const before = p.flowkit('commit-message');
  assert.equal(before.status, 1);
  assert.match(before.stderr, /verify/i);
  assert.equal(p.flowkit('verify').status, 0);
  fs.writeFileSync(path.join(p.root, 'sum.js'), 'exports.sum = (a, b) => b + a;\n');
  assert.equal(p.flowkit('commit-message').status, 1, 'changed since it was verified');
});
