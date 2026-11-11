const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

// Asking a command for help must not run it: `review --help` used to launch a review round,
// and `init --help` to install the kit.
const commands = [['init'], ['start', 'x'], ['verify'], ['review', '--by', 'codex'], ['close'], ['status']];
for (const args of commands)
  for (const flag of ['--help', '-h'])
    test(`flowkit ${args.join(' ')} ${flag} prints the usage and does nothing else`, () => {
      const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-help-')));
      dirs.push(base);
      const root = path.join(base, 'repo'),
        tools = path.join(base, 'tools'),
        marker = path.join(base, 'reviewer-ran');
      fs.mkdirSync(root);
      fs.mkdirSync(tools);
      spawnSync('git', ['init', '-q'], {cwd: root});
      for (const name of ['codex', 'claude']) {
        fs.writeFileSync(path.join(tools, name), `#!/bin/sh\ntouch '${marker}'\n`);
        fs.chmodSync(path.join(tools, name), 0o755);
      }
      const {NODE_TEST_CONTEXT, ...inherited} = process.env;
      const before = fs.readdirSync(root);
      const result = spawnSync(process.execPath, [cli, ...args, flag], {
        cwd: root,
        encoding: 'utf8',
        env: {...inherited, PATH: tools + path.delimiter + process.env.PATH},
      });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /flowkit verify \[id\]/);
      assert.deepEqual(fs.readdirSync(root), before, 'the project is untouched');
      assert.ok(!fs.existsSync(path.join(root, '.git/flowkit')), 'no run store was created');
      assert.ok(!fs.existsSync(marker), 'no reviewer was launched');
    });

test('the usage still prints with no command, `help`, `--help` and `-h`', () => {
  for (const args of [[], ['help'], ['--help'], ['-h']]) {
    const result = spawnSync(process.execPath, [cli, ...args], {encoding: 'utf8'});
    assert.equal(result.status, 0);
    assert.match(result.stdout, /flowkit verify \[id\]/);
  }
});
