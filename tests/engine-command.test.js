const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

// The engine is `flowkit` on the PATH where a plugin installed it, and `node
// .flowkit/bin/flowkit` in a checkout with its own install. The flow skill says so once and
// then names the command, so both kinds of install read the same text.
test('the flow skill names the engine as flowkit, and says once how a per-checkout install runs it', () => {
  const text = fs.readFileSync(path.join(kit, 'skills/flow/SKILL.md'), 'utf8');
  const mentions = text.match(/node \.flowkit\/bin\/flowkit/g) || [];
  assert.equal(mentions.length, 1, 'the per-checkout form appears once, where it is explained');
  for (const command of ['start', 'verify', 'review', 'commit-message', 'close', 'skills'])
    assert.match(text, new RegExp('(^|[`\\s])flowkit ' + command + '\\b', 'm'), command);
});

// The gate's message is what the model reads when a commit is blocked: it has to name a
// command that exists in the session it was blocked in, whichever install that is.
test('a blocked commit tells the agent to run flowkit verify, not a path only one install has', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-engine-')));
  try {
    spawnSync('git', ['init', '-q'], {cwd: root});
    fs.writeFileSync(path.join(root, 'run.json'), JSON.stringify({tests: [], testCmd: ['true']}));
    spawnSync(process.execPath, [cli, 'start', 'w', '--config', 'run.json'], {cwd: root, env});
    const gate = spawnSync(process.execPath, [cli, 'gate'], {cwd: root, env, encoding: 'utf8'});
    assert.equal(gate.status, 2);
    assert.match(gate.stderr, /`flowkit verify`/);
    assert.doesNotMatch(gate.stderr, /\.flowkit\/bin/);
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});
