const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));
const {NODE_TEST_CONTEXT, ...env} = process.env;
const kit = path.resolve(__dirname, '..');

test('init installs the security-audit skill for both runtimes, with the validators it runs', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-security-')));
  dirs.push(root);
  spawnSync('git', ['init', '-q'], {cwd: root});
  const init = spawnSync(process.execPath, [cli, 'init'], {cwd: root, encoding: 'utf8', env});
  assert.equal(init.status, 0, init.stderr);
  for (const base of ['.claude/skills', '.agents/skills']) {
    const dir = path.join(root, base, 'security-audit');
    assert.match(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8'), /^name: security-audit$/m);
    for (const file of ['validate-findings.cjs', 'validate-coverage-ledger.cjs', 'report-schema.json'])
      assert.ok(fs.existsSync(path.join(dir, file)), `${base}: ${file}`);
    assert.deepEqual(
      fs.readdirSync(dir).filter(file => file.endsWith('.test.cjs')),
      [],
      'the validators’ own tests are not shipped',
    );
  }
});

test('the vendored skill says where it comes from and under which licence', () => {
  const entry = JSON.parse(fs.readFileSync(path.join(kit, 'skills.json'), 'utf8')).skills.find(
    skill => skill.name === 'security-audit',
  );
  assert.equal(entry.role, 'on-demand');
  assert.equal(entry.origin, 'cloudflare/security-audit-skill');
  assert.match(fs.readFileSync(path.join(kit, entry.license), 'utf8'), /MIT License[\s\S]*Cloudflare/);
  const skill = fs.readFileSync(path.join(kit, 'skills/security-audit/SKILL.md'), 'utf8');
  assert.match(skill, /cloudflare\/security-audit-skill/);
});

// The audit is read-only by the skill's own rule; a finding becomes real the way every
// review finding does here — a failing test — and the full six-phase audit is far too
// expensive to start on its own.
test('the flow loads security-audit in guidance mode when a verified diff crosses a trust boundary', () => {
  const flow = fs.readFileSync(path.join(kit, 'skills/flow/SKILL.md'), 'utf8');
  const verify = flow.slice(flow.indexOf('## 4. Verify'), flow.indexOf('## 5.'));
  const pointer = verify.slice(
    verify.indexOf('security-audit') - 400,
    verify.indexOf('security-audit') + 900,
  );
  assert.match(verify, /`security-audit`/);
  assert.match(pointer, /trust boundary/i);
  assert.match(pointer, /criticalPaths/);
  assert.match(pointer, /guidance mode/i);
  assert.match(pointer, /failing test/i);
  assert.match(pointer, /full audit/i);
  assert.match(pointer, /user/i);
});
