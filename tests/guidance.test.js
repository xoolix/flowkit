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
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-guidance-')));
  dirs.push(root);
  spawnSync('git', ['init', '-q'], {cwd: root});
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  const skills = () => {
    const result = spawnSync(process.execPath, [cli, 'skills'], {cwd: root, encoding: 'utf8', env});
    return {...result, json: JSON.parse(result.stdout.trim().split('\n').at(-1))};
  };
  spawnSync(process.execPath, [cli, 'init', '--shared'], {cwd: root, encoding: 'utf8', env});
  return {root, write, skills};
}
const CONVENTIONS = '\n## Testing\n- vitest, tests in __tests__/\n\n## Git\n- commit when asked\n';

test('a project whose only instructions are the flowkit pointer is told that both runtimes work without conventions', () => {
  const p = project();
  const result = p.skills();
  const g = result.json.guidance;
  assert.equal(g.files['AGENTS.md'].exists, true);
  assert.equal(g.files['AGENTS.md'].conventions, false, 'the pointer block alone is not conventions');
  assert.deepEqual(g.readBy.claude, ['AGENTS.md']);
  assert.deepEqual(g.readBy.codex, ['AGENTS.md']);
  assert.match(g.issues.join('\n'), /no conventions/i);
  assert.match(result.stderr, /no conventions|conventions/i);
});

test('conventions in AGENTS.md reach both runtimes', () => {
  const p = project();
  fs.appendFileSync(path.join(p.root, 'AGENTS.md'), CONVENTIONS);
  const g = p.skills().json.guidance;
  assert.equal(g.files['AGENTS.md'].conventions, true);
  assert.deepEqual(g.issues, []);
});

test('a CLAUDE.md hides AGENTS.md from Claude Code unless it imports it', () => {
  const p = project();
  fs.appendFileSync(path.join(p.root, 'AGENTS.md'), CONVENTIONS);
  p.write('CLAUDE.md', '# Team\n\nBehaviour notes only.\n');
  let g = p.skills().json.guidance;
  assert.deepEqual(g.readBy.claude, ['CLAUDE.md']);
  assert.deepEqual(g.readBy.codex, ['AGENTS.md']);
  assert.match(g.issues.join('\n'), /CLAUDE\.md.*AGENTS\.md|hides|@AGENTS\.md/i);
  p.write('CLAUDE.md', '@AGENTS.md\n\n# Team\n\nBehaviour notes only.\n');
  g = p.skills().json.guidance;
  assert.deepEqual(g.readBy.claude.sort(), ['AGENTS.md', 'CLAUDE.md']);
  assert.deepEqual(g.issues, []);
});

test('conventions kept only under .claude/ are reported as invisible to Codex', () => {
  const p = project();
  fs.mkdirSync(path.join(p.root, '.claude/rules'), {recursive: true});
  p.write('.claude/rules/git.md', '# Git\n- never push\n');
  const g = p.skills().json.guidance;
  assert.equal(g.files['.claude/rules/'].exists, true);
  assert.match(g.issues.join('\n'), /codex.*(cannot see|does not read).*\.claude\/rules/i);
});

test('a project with no instruction file at all is reported for both runtimes', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-guidance-')));
  dirs.push(root);
  spawnSync('git', ['init', '-q'], {cwd: root});
  const result = spawnSync(process.execPath, [cli, 'skills'], {cwd: root, encoding: 'utf8', env});
  const g = JSON.parse(result.stdout.trim().split('\n').at(-1)).guidance;
  assert.deepEqual(g.readBy, {claude: [], codex: []});
  assert.match(g.issues.join('\n'), /claude/i);
  assert.match(g.issues.join('\n'), /codex/i);
});

// An install nothing points at is the fuego-rossi case: the kit was there for a week, every
// skill in place, and no agent ever entered the flow because no instruction file named it.
test('an installed kit that no instruction file names is reported as an issue', () => {
  const p = project();
  fs.appendFileSync(path.join(p.root, 'AGENTS.md'), CONVENTIONS);
  // A shared install writes the pointer itself; drop it to get the local-install shape.
  fs.writeFileSync(
    path.join(p.root, 'AGENTS.md'),
    fs
      .readFileSync(path.join(p.root, 'AGENTS.md'), 'utf8')
      .replace(/<!-- flowkit:start -->[\s\S]*?<!-- flowkit:end -->/, ''),
  );
  let result = p.skills();
  assert.match(result.json.guidance.issues.join('\n'), /flow/i);
  assert.match(result.stderr, /flow/i);

  // Any wording does: what matters is that something a runtime reads names the kit.
  fs.appendFileSync(
    path.join(p.root, 'AGENTS.md'),
    '\n## Building and fixing code\n- If `.flowkit/` exists, follow the `flow` skill and let `node .flowkit/bin/flowkit verify` decide.\n',
  );
  result = p.skills();
  assert.deepEqual(result.json.guidance.issues, []);
});
