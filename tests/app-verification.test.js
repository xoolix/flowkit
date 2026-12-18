const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const phrase = words => new RegExp(words.split(' ').join('\\s+'));
const manifest = name => JSON.parse(read('skills.json')).skills.find(s => s.name === name);

test('create-app-verification ships on demand, adapted from pstack, and generates a drive-<app> skill', () => {
  const skill = manifest('create-app-verification');
  assert.ok(skill, 'declared in skills.json');
  assert.equal(skill.role, 'on-demand');
  assert.equal(skill.origin, 'cursor/plugins');
  assert.match(skill.version, /adapted/);
  assert.equal(skill.license, 'third-party/pstack.LICENSE');

  const text = read('skills/create-app-verification/SKILL.md');
  assert.match(text, /^name: create-app-verification$/m);
  assert.doesNotMatch(
    text,
    /disable-model-invocation/,
    'the flow offers it, so the model must be able to run it',
  );
  assert.match(text, /pstack[\s\S]{0,300}MIT/);
  assert.match(text, /`\.agents\/skills\/drive-<app>\/`/);
  assert.doesNotMatch(
    text,
    /\.cursor\/|control-ui|control-cli|`\/loop`|subagent_type/,
    'no Cursor-only reach',
  );
  for (const section of ['Launch', 'Targets', 'Doctor', 'Drive', 'Profiles', 'Evidence', 'Cleanup'])
    assert.match(text, new RegExp(`\\*\\*${section}\\.?\\*\\*`), section);
  for (const profile of ['`desktop` 1440×900', '`tablet` 1024×768', '`mobile` 390×844', '`mobile-slow-3g`'])
    assert.ok(text.includes(profile), profile);
  assert.match(
    text,
    phrase('reported as unreached'),
    'a profile the harness cannot apply is never skipped in silence',
  );
  assert.match(text, /read-only unless/, 'staging journeys do not mutate by default');
  assert.match(text, /work\/<run>\/evidence\/<feature>\/<profile>/);
  assert.match(text, /Claude in Chrome/);
  assert.match(text, /user's yes/);
  assert.match(text, /\]\(references\/feature-map-example\/README\.md\)/, 'points at the example it ships');
  for (const file of ['README.md', 'create-note.md', 'search.md'])
    assert.ok(
      fs.existsSync(path.join(kit, 'skills/create-app-verification/references/feature-map-example', file)),
      file,
    );
});

test('maintain-app-verification ships on demand and keeps the map honest without touching product code', () => {
  const skill = manifest('maintain-app-verification');
  assert.ok(skill, 'declared in skills.json');
  assert.equal(skill.role, 'on-demand');
  const text = read('skills/maintain-app-verification/SKILL.md');
  assert.match(text, /^name: maintain-app-verification$/m);
  assert.match(text, /pstack[\s\S]{0,300}MIT/);
  assert.match(text, /drive-<app>/);
  assert.match(text, /Never edit product code/);
  assert.match(text, /every profile/i);
  assert.match(text, /one commit[\s\S]{0,80}user's yes/);
  assert.doesNotMatch(text, /\.cursor\/|one PR|subagent_type/);
});

test('init installs both skills and the feature-map example for Claude Code and Codex', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-av-')));
  try {
    spawnSync('git', ['init', '-q'], {cwd: root});
    assert.equal(spawnSync(process.execPath, [cli, 'init'], {cwd: root, env}).status, 0);
    for (const dir of ['.claude/skills', '.agents/skills']) {
      assert.ok(fs.existsSync(path.join(root, dir, 'maintain-app-verification/SKILL.md')), dir);
      assert.ok(
        fs.existsSync(
          path.join(root, dir, 'create-app-verification/references/feature-map-example/search.md'),
        ),
        dir,
      );
    }
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test('the flow drives the app for UI changes as evidence, never as the verdict, and offers to create the skill', () => {
  const flow = read('skills/flow/SKILL.md');
  const verify = flow.slice(flow.indexOf('## 4. Verify'), flow.indexOf('## 5. Deliver'));
  assert.match(verify, /`drive-<app>`/);
  assert.match(verify, /every profile/);
  assert.match(verify, phrase('evidence, not the verdict'));
  assert.match(verify, /`create-app-verification`/);
  assert.match(flow, /`maintain-app-verification`/);
});
