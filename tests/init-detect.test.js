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

function project({authors = ['me'], remote} = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-detect-')));
  dirs.push(root);
  const git = (...args) => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  git('init', '-q');
  fs.writeFileSync(path.join(root, 'a.txt'), '1\n');
  for (const [i, author] of authors.entries()) {
    fs.appendFileSync(path.join(root, 'a.txt'), `${i}\n`);
    git('add', '-A');
    git('-c', `user.name=${author}`, '-c', `user.email=${author}@x`, 'commit', '-qm', `c${i}`);
  }
  if (remote) git('remote', 'add', 'origin', remote);
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
  };
  const init = (...flags) => {
    const result = spawnSync(process.execPath, [cli, 'init', ...flags], {
      cwd: root,
      encoding: 'utf8',
      env,
    });
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  const status = () =>
    spawnSync('git', ['status', '--porcelain', '--untracked-files=all'], {
      cwd: root,
      encoding: 'utf8',
    }).stdout;
  return {root, git, write, init, status};
}

test('a repository with several authors is installed as --local unless told otherwise', () => {
  const p = project({
    authors: ['ana', 'bo', 'ana', 'cy'],
    remote: 'https://github.com/org/app.git',
  });
  const result = p.init();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.json.local, true);
  assert.match(result.json.localReason, /3 authors|authors/i);
  assert.equal(p.status(), '', 'team repository left clean');
  assert.ok(fs.existsSync(path.join(p.root, '.claude/settings.local.json')));
});

test('one author and no remote is a repository of your own: installed into the tree', () => {
  const p = project({authors: ['me', 'me', 'me']});
  const result = p.init();
  assert.equal(result.json.local, false);
  assert.match(result.json.localReason, /no remote/);
  assert.ok(fs.existsSync(path.join(p.root, '.claude/settings.json')));
  assert.notEqual(p.status(), '');
});

// A new repository in a team's organisation has one author and, on its first day, no
// commits at all — and installing into the tree there writes files the team will pull.
// Twice in one session that guess put a pointer block in someone's AGENTS.md by accident.
test('a thin history with a remote is read as shared: nothing of the team is written', () => {
  for (const authors of [['me'], []]) {
    const p = project({authors, remote: 'https://github.com/org/new-thing.git'});
    // With no commits the fixture's own file is already untracked, so what matters is that
    // init adds nothing to what Git can see.
    const before = p.status();
    const result = p.init();
    assert.equal(result.json.local, true, JSON.stringify(authors));
    assert.match(result.json.localReason, /a remote others can clone/);
    assert.equal(p.status(), before, 'no team file touched');
    assert.ok(fs.existsSync(path.join(p.root, '.claude/settings.local.json')));
    assert.equal(fs.existsSync(path.join(p.root, '.claude/settings.json')), false);
    assert.equal(fs.existsSync(path.join(p.root, 'AGENTS.md')), false);
    // The team opts in explicitly, and then the pointer is written.
    assert.equal(p.init('--shared').json.local, false);
    assert.match(fs.readFileSync(path.join(p.root, 'AGENTS.md'), 'utf8'), /flowkit:start/);
  }
});

test('--shared and --local override the detection', () => {
  const shared = project({authors: ['ana', 'bo', 'cy']});
  assert.equal(shared.init('--shared').json.local, false);
  const local = project({authors: ['me']});
  assert.equal(local.init('--local').json.local, true);
  assert.equal(local.status(), '');
});

test('flowkit.json is proposed from the project scripts, and never rewritten once it exists', () => {
  const p = project();
  p.write(
    'package.json',
    JSON.stringify({
      scripts: {
        test: 'vitest run',
        typecheck: 'tsc --noEmit',
        lint: 'eslint .',
        'lint:fix': 'eslint --fix .',
        build: 'next build',
        check: 'npm run lint && npm test',
      },
    }),
  );
  p.write('pnpm-lock.yaml', '');
  const result = p.init();
  const config = JSON.parse(fs.readFileSync(path.join(p.root, 'flowkit.json'), 'utf8'));
  // check mode only: typecheck, lint, test; not build, not lint:fix, not the aggregate `check`.
  assert.deepEqual(config.regress, [
    ['pnpm', 'run', 'typecheck'],
    ['pnpm', 'run', 'lint'],
    ['pnpm', 'test'],
  ]);
  assert.match(result.stderr, /flowkit\.json.*proposed|proposed.*flowkit\.json/is);
  fs.writeFileSync(path.join(p.root, 'flowkit.json'), '{"regress":[["mine"]]}\n');
  p.init();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(p.root, 'flowkit.json'), 'utf8')), {
    regress: [['mine']],
  });
});

test('other stacks get their conventional commands, and an unknown one an empty list with a note', () => {
  const py = project();
  py.write('pyproject.toml', '[tool.pytest.ini_options]\n');
  py.write('uv.lock', '');
  py.init();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(py.root, 'flowkit.json'), 'utf8')).regress, [
    ['uv', 'run', 'pytest'],
  ]);
  const go = project();
  go.write('go.mod', 'module x\n');
  go.init();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(go.root, 'flowkit.json'), 'utf8')).regress, [
    ['go', 'vet', './...'],
    ['go', 'test', './...'],
  ]);
  const none = project();
  const result = none.init();
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(none.root, 'flowkit.json'), 'utf8')).regress, []);
  assert.match(result.stderr, /regress/i);
});

test('a project skill only one runtime can see is bridged with a symlink, hidden under --local', () => {
  const p = project({authors: ['ana', 'bo', 'cy']});
  p.write('.agents/skills/domain-traps/SKILL.md', '---\nname: domain-traps\ndescription: Data traps.\n---\n');
  p.write('.claude/skills/ui-rules/SKILL.md', '---\nname: ui-rules\ndescription: UI rules.\n---\n');
  p.git('add', '-A');
  p.git('-c', 'user.name=ana', '-c', 'user.email=a@x', 'commit', '-qm', 'skills');
  const result = p.init();
  assert.equal(result.json.local, true);
  assert.deepEqual(result.json.bridged.sort(), ['.agents/skills/ui-rules', '.claude/skills/domain-traps']);
  const link = path.join(p.root, '.claude/skills/domain-traps');
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.equal(fs.readlinkSync(link), '../../.agents/skills/domain-traps');
  assert.ok(fs.existsSync(path.join(link, 'SKILL.md')));
  assert.equal(p.status(), '', 'links are excluded like the rest of a local install');
  const audit = spawnSync(process.execPath, [path.join(p.root, '.flowkit/bin/flowkit'), 'skills'], {
    cwd: p.root,
    encoding: 'utf8',
    env,
  });
  const own = JSON.parse(audit.stdout.trim().split('\n').at(-1)).project;
  assert.deepEqual(own.find(s => s.name === 'domain-traps').issues, []);
  assert.deepEqual(p.init().json.bridged, [], 'idempotent');
});

test('in a shared install the bridge links are ordinary files for the team to commit', () => {
  const p = project();
  p.write('.agents/skills/domain-traps/SKILL.md', '---\nname: domain-traps\ndescription: Data traps.\n---\n');
  const result = p.init('--shared');
  assert.deepEqual(result.json.bridged, ['.claude/skills/domain-traps']);
  assert.match(p.status(), /\.claude\/skills\/domain-traps/);
});

test('a lint script that rewrites files is never proposed as a regression; eslint goes in check mode', () => {
  const p = project();
  p.write(
    'package.json',
    JSON.stringify({
      scripts: {lint: 'eslint "{src,test}/**/*.ts" --fix', format: 'prettier --write .', test: 'jest'},
      devDependencies: {eslint: '9'},
    }),
  );
  p.write('yarn.lock', '');
  p.init();
  const config = JSON.parse(fs.readFileSync(path.join(p.root, 'flowkit.json'), 'utf8'));
  assert.ok(
    !config.regress.some(argv => argv.includes('lint') || argv.includes('format')),
    JSON.stringify(config.regress),
  );
  assert.deepEqual(config.regress, [
    ['npx', 'eslint', '{src,test}/**/*.ts'],
    ['yarn', 'test'],
  ]);
});
