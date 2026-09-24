const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const cli = path.resolve(__dirname, '../bin/flowkit');
const {NODE_TEST_CONTEXT, ...env} = process.env;
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

function project() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-pskills-')));
  dirs.push(root, root + '-run.json');
  spawnSync('git', ['init', '-q'], {cwd: root});
  const skill = (base, name, frontmatter) => {
    fs.mkdirSync(path.join(root, base, name), {recursive: true});
    fs.writeFileSync(path.join(root, base, name, 'SKILL.md'), `---\n${frontmatter}\n---\nBody.\n`);
  };
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {cwd: root, encoding: 'utf8', env});
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  return {root, skill, run};
}

test('flowkit skills audits the project own skills: who can see each one, whether it can trigger, and what it duplicates', () => {
  const p = project();
  p.skill(
    '.claude/skills',
    'react-rules',
    'name: react-rules\ndescription: React conventions for this repo. Use when editing components.',
  );
  p.skill(
    '.agents/skills',
    'react-rules',
    'name: react-rules\ndescription: React conventions for this repo. Use when editing components.',
  );
  // Domain knowledge that only Codex can see, because Claude Code does not read .agents/.
  p.skill(
    '.agents/skills',
    'data-gotchas',
    'name: data-gotchas\ndescription: >\n  Timezone and dedup traps\n  that produce wrong numbers.',
  );
  p.skill('.claude/skills', 'mute', 'name: mute\ndescription:');
  p.skill('.agents/skills', 'diagnose', 'name: diagnose\ndescription: Diagnosis loop for hard bugs.');
  assert.equal(p.run('init').status, 0);
  // init bridges one-runtime skills; a skill added after it is what the audit still catches.
  fs.rmSync(path.join(p.root, '.claude/skills/data-gotchas'), {recursive: true, force: true});

  const result = p.run('skills');
  assert.equal(result.status, 0, result.stderr);
  const own = Object.fromEntries(result.json.project.map(skill => [skill.name, skill]));
  assert.deepEqual(Object.keys(own).sort(), ['data-gotchas', 'diagnose', 'mute', 'react-rules']);
  assert.deepEqual([own['react-rules'].claude, own['react-rules'].codex], [true, true]);
  assert.deepEqual(own['react-rules'].issues, []);
  assert.deepEqual([own['data-gotchas'].claude, own['data-gotchas'].codex], [false, true]);
  assert.match(own['data-gotchas'].issues.join('\n'), /claude.*cannot see|not visible to claude/i);
  assert.match(own.mute.issues.join('\n'), /description/i);
  assert.equal(own.diagnose.sameJobAs, 'diagnosing-bugs');
  // Kit skills are not listed twice.
  assert.equal(own.flow, undefined);
  assert.match(result.stderr, /data-gotchas/);
  assert.match(result.stderr, /project skill.*wins|prefer the project/i);
});

test('skills routed in flowkit.json are shown when the run starts and named again for the files that changed', () => {
  const p = project();
  p.skill('.claude/skills', 'react-rules', 'name: react-rules\ndescription: React conventions.');
  p.skill('.claude/skills', 'data-gotchas', 'name: data-gotchas\ndescription: Data traps.');
  fs.writeFileSync(
    path.join(p.root, 'flowkit.json'),
    JSON.stringify({
      projectSkills: [
        {use: 'react-rules', when: ['ui/', '*.tsx']},
        {use: 'data-gotchas', when: ['db/**']},
        {use: 'gone', when: ['**']},
      ],
    }),
  );
  fs.mkdirSync(path.join(p.root, 'db'));
  fs.writeFileSync(path.join(p.root, 'db/query.js'), 'module.exports = 1;\n');
  fs.writeFileSync(p.root + '-run.json', JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));

  const started = p.run('start', 'work', '--config', p.root + '-run.json');
  assert.equal(started.status, 0, started.stderr);
  // Before any code is written, the agent is told which house skills exist and for what.
  assert.deepEqual(
    started.json.projectSkills.map(entry => entry.use),
    ['react-rules', 'data-gotchas', 'gone'],
  );
  assert.match(started.stderr, /react-rules.*ui\//);
  assert.match(started.stderr, /gone.*not found/i);

  fs.writeFileSync(path.join(p.root, 'db/query.js'), 'module.exports = 2;\n');
  const verified = p.run('verify');
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(verified.json.projectSkills, ['data-gotchas', 'gone']);
  assert.match(verified.stderr, /project skills? for the files you changed: data-gotchas/i);
  assert.doesNotMatch(verified.stderr, /react-rules/);
});

test('routing entries are validated when the run starts', () => {
  const p = project();
  fs.writeFileSync(path.join(p.root, 'flowkit.json'), JSON.stringify({projectSkills: [{use: 'x'}]}));
  fs.writeFileSync(p.root + '-run.json', JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '0']}));
  const result = p.run('start', 'work', '--config', p.root + '-run.json');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /projectSkills/);
});
