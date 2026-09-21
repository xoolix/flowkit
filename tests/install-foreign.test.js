const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;

test("a skill the project already has under the same name is the project's: skipped whole, never mixed", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-foreign-')));
  process.on('exit', () => fs.rmSync(root, {recursive: true, force: true}));
  spawnSync('git', ['init', '-q'], {cwd: root});
  const theirs = path.join(root, '.agents/skills/tdd');
  fs.mkdirSync(theirs, {recursive: true});
  fs.writeFileSync(path.join(theirs, 'SKILL.md'), '---\nname: tdd\n---\nThe team version.\n');
  const init = () => spawnSync(process.execPath, [cli, 'init'], {cwd: root, encoding: 'utf8', env});

  for (const attempt of [1, 2]) {
    const result = init();
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout.trim().split('\n').at(-1));
    assert.deepEqual(fs.readdirSync(theirs), ['SKILL.md'], 'no kit files mixed into their skill');
    assert.match(fs.readFileSync(path.join(theirs, 'SKILL.md'), 'utf8'), /The team version/);
    assert.deepEqual(report.skipped, ['.agents/skills/tdd'], 'attempt ' + attempt);
    // The same skill is still installed where it did not exist, and the rest everywhere.
    assert.ok(fs.existsSync(path.join(root, '.claude/skills/tdd/tests.md')));
    assert.ok(fs.existsSync(path.join(root, '.agents/skills/flow/SKILL.md')));
  }
});
