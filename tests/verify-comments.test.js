const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const kit = path.resolve(__dirname, '..');
const cli = path.join(kit, 'bin/flowkit');
const read = file => fs.readFileSync(path.join(kit, file), 'utf8');
const phrase = words => new RegExp(words.split(' ').join('\\s+'), 'i');
const dirs = [];
process.on('exit', () => dirs.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));

function project(files) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-comments-')));
  dirs.push(base);
  const root = path.join(base, 'repo');
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true});
    fs.writeFileSync(path.join(root, name), text);
  };
  fs.mkdirSync(root);
  spawnSync('git', ['init', '-q'], {cwd: root});
  for (const [name, text] of Object.entries(files)) write(name, text);
  const {NODE_TEST_CONTEXT, ...env} = process.env;
  const flowkit = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      cwd: root,
      encoding: 'utf8',
      env,
      maxBuffer: 1 << 28,
    });
    let json = null;
    try {
      json = JSON.parse(result.stdout.trim().split('\n').at(-1));
    } catch {}
    return {...result, json};
  };
  const config = path.join(base, 'run.json');
  fs.writeFileSync(config, JSON.stringify({tests: [], testCmd: [process.execPath, '-e', '']}));
  assert.equal(flowkit('start', 'c', '--config', config).status, 0);
  const git = (...args) => {
    const result = spawnSync('git', args, {cwd: root, encoding: 'utf8'});
    assert.equal(result.status, 0, result.stderr);
    return result;
  };
  return {root, env, write, flowkit, git};
}

test('verify lists every comment line the change adds, by file and line, without changing the verdict', () => {
  const p = project({'sum.js': 'exports.sum = (a, b) => a - b;\n', 'job.py': 'x = 1\n'});
  p.write(
    'sum.js',
    [
      '// adds two numbers',
      'exports.sum = (a, b) => a + b;',
      '/* old version:',
      ' * a - b',
      ' */',
      'exports.url = "http://x"; ',
    ].join('\n') + '\n',
  );
  p.write('job.py', 'x = 1\n# bump x\nx += 1\n');
  p.write('query.sql', 'select 1; \n-- all rows\n');
  p.write('page.html', '<p>hi</p>\n<!-- banner -->\n');
  const r = p.flowkit('verify');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.json.ok, true);
  const listed = r.json.comments.map(c => `${c.file}:${c.line}`);
  assert.deepEqual(listed.sort(), [
    'job.py:2',
    'page.html:2',
    'query.sql:2',
    'sum.js:1',
    'sum.js:3',
    'sum.js:4',
    'sum.js:5',
  ]);
  assert.equal(r.json.comments.find(c => c.file === 'job.py').text, '# bump x');
  assert.match(r.stderr, /7 comment lines added/);
  assert.match(r.stderr, /sum\.js:1 \/\/ adds two numbers/);
  assert.match(r.stderr, /`?no-comments`?/);
});

test('a shebang, Markdown, a URL and a change with no comments list nothing', () => {
  const p = project({'tool.sh': 'echo a\n'});
  p.write('tool.sh', '#!/bin/sh\necho b\n');
  p.write('README.md', '# Title\n\n<!-- toc -->\n');
  p.write('net.js', 'const u = "http://example.com/#anchor";\n');
  const r = p.flowkit('verify');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.json.comments, []);
  assert.doesNotMatch(r.stderr, /comment lines? added/);
});

test('Comment Sicko keeps a flow or architecture comment only while it is true today', () => {
  const brief = read('skills/no-comments/comment-sicko.md');
  const keeps = brief.slice(brief.indexOf('Only these exceptions'), brief.indexOf('That list'));
  assert.match(keeps, /[Ff]low or architecture/);
  assert.match(keeps, phrase('how this module fits the system'));
  assert.match(keeps, phrase('true today'));
  assert.match(keeps, /stale[\s\S]{0,40}dies/);
  assert.match(keeps, /[Nn]arrat[\s\S]{0,80}next lines/);
});

test("the flow sends the agent from verify's comment list to no-comments", () => {
  const flow = read('skills/flow/SKILL.md');
  const implement = flow.slice(flow.indexOf('## 3. Implement'), flow.indexOf('## 4. Verify'));
  assert.match(implement, /`verify` lists[\s\S]{0,80}comment/);
  assert.match(read('skills/flow/verify.md'), /`comments`/);
  assert.match(read('AGENTS.md'), /flow or architecture/i);
});

test('the summary lists every added comment in full, however many there are', () => {
  const p = project({});
  const long = '// ' + 'x'.repeat(150);
  p.write('many.js', Array.from({length: 11}, (_, i) => `// note ${i}`).join('\n') + '\n' + long + '\n');
  const r = p.flowkit('verify');
  for (let i = 0; i < 11; i++) assert.match(r.stderr, new RegExp(`many\\.js:${i + 1} // note ${i}\\b`));
  assert.ok(r.stderr.includes(`many.js:12 ${long}`), 'long comment printed whole');
});

test("comments keep their file's real path under diff.noprefix and with a tab in the name", () => {
  const p = project({'sum.js': 'exports.a = 1;\n'});
  p.git('config', 'diff.noprefix', 'true');
  p.write('sum.js', 'exports.a = 1;\n// boundary\n');
  p.write('we\tird.js', '// boundary\n');
  const r = p.flowkit('verify');
  assert.deepEqual(r.json.comments.map(c => c.file).sort(), ['sum.js', 'we\tird.js']);
});

test('an added line that begins with "++ " is code, not a file header', () => {
  const p = project({});
  p.write('count.js', 'let counter = 0;\n++ counter;\n// boundary\n');
  const r = p.flowkit('verify');
  assert.deepEqual(
    r.json.comments.map(c => `${c.file}:${c.line}`),
    ['count.js:3'],
  );
});

test('line numbers stay right when Git merges hunks with context', () => {
  const p = project({'ab.js': 'const a = 1;\nconst b = 2;\n'});
  p.git('config', 'diff.interHunkContext', '10');
  p.write('ab.js', '// first\nconst a = 1;\nconst b = 2;\n// second\n');
  const r = p.flowkit('verify');
  assert.deepEqual(
    r.json.comments.map(c => `${c.file}:${c.line}`),
    ['ab.js:1', 'ab.js:4'],
  );
});

test('a failing textconv driver neither breaks verify nor replaces the scanned text', () => {
  const p = project({'sum.js': 'exports.a = 1;\n', '.gitattributes': '*.js diff=broken\n'});
  p.git('config', 'diff.broken.textconv', 'false');
  p.write('sum.js', 'exports.a = 1;\n// boundary\n');
  const r = p.flowkit('verify');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    r.json.comments.map(c => c.file),
    ['sum.js'],
  );
});

test('a file named like a glob is diffed as itself', () => {
  const p = project({});
  p.write('*.js', '// wildcard\n');
  p.write('other.js', '// other\n');
  const r = p.flowkit('verify');
  assert.deepEqual(r.json.comments.map(c => `${c.file} ${c.text}`).sort(), [
    '*.js // wildcard',
    'other.js // other',
  ]);
});

test('a code file Git treats as binary still has its comments listed', () => {
  const p = project({'sum.js': 'exports.a = 1;\n', '.gitattributes': '*.js -diff\n'});
  p.write('sum.js', 'exports.a = 1;\n// boundary\n');
  const r = p.flowkit('verify');
  assert.deepEqual(
    r.json.comments.map(c => `${c.file}:${c.line}`),
    ['sum.js:2'],
  );
});

test('a change with hundreds of thousands of comment lines still prints its verdict', () => {
  const p = project({});
  p.write('huge.js', '// note\n'.repeat(200000));
  const r = p.flowkit('verify');
  assert.equal(r.status, 0, r.stderr.slice(-500));
  assert.equal(r.json.comments.length, 200000);
});

test('SQL block comments and Terraform // comments are listed too', () => {
  const p = project({});
  p.write('query.sql', '/* query boundary */\nselect 1;\n');
  p.write('main.tf', '// infrastructure boundary\n# also this\n');
  const r = p.flowkit('verify');
  assert.deepEqual(r.json.comments.map(c => `${c.file}:${c.line}`).sort(), [
    'main.tf:1',
    'main.tf:2',
    'query.sql:1',
  ]);
});

test('a comment that follows code on its line is listed, a marker inside a string is not', () => {
  const p = project({});
  p.write(
    'retry.js',
    [
      'const retries = 3; // retry transient failures',
      'const s = "a // b", t = `c /* d`;',
      "const u = 'it\\'s // fine';",
      'const cdn = "x"; /* trailing block */',
    ].join('\n') + '\n',
  );
  p.write('job.py', 'x = 1  # bump x\nurl = "a # b"\n');
  p.write('ci.yml', 'url: http://x/#y\nretries: 3 # flaky runner\n');
  p.write('run.sh', 'echo $# ${#arr}\n');
  p.write('ptr.c', '*ptr = 1;\n');
  const r = p.flowkit('verify');
  assert.deepEqual(r.json.comments.map(c => `${c.file}:${c.line}`).sort(), [
    'ci.yml:2',
    'job.py:1',
    'retry.js:1',
    'retry.js:4',
  ]);
  assert.equal(
    r.json.comments.find(c => c.file === 'retry.js').text,
    'const retries = 3; // retry transient failures',
  );
});

for (const [call, failing] of [
  ['the diff of a file', '--literal-pathspecs'],
  ['the list of deleted files', '--diff-filter=D'],
])
  test(`a comment scan whose git call for ${call} fails leaves the verdict intact and names the unscanned files`, () => {
    const p = project({});
    p.write('a.js', '// note\n');
    p.write('notes.md', 'text\n');
    const hook = path.join(path.dirname(p.root), 'failing-git.cjs');
    fs.writeFileSync(
      hook,
      `const cp = require('child_process'), spawn = cp.spawnSync;
cp.spawnSync = (cmd, args, opts) =>
  spawn(cmd === 'git' && args.includes(${JSON.stringify(failing)}) ? 'missing-git-binary' : cmd, args, opts);`,
    );
    const r = spawnSync(process.execPath, [cli, 'verify'], {
      cwd: p.root,
      encoding: 'utf8',
      env: {...p.env, NODE_OPTIONS: `--require=${hook}`},
    });
    assert.equal(r.status, 0, r.stderr);
    const verdict = JSON.parse(r.stdout.trim().split('\n').at(-1));
    assert.equal(verdict.ok, true);
    assert.deepEqual(verdict.commentsUnscanned, ['a.js']);
    assert.match(r.stderr, /comment scan incomplete[\s\S]*a\.js/);
  });

test('the summary escapes control characters in a comment and its path, the JSON keeps them', () => {
  const p = project({});
  p.write('a\x1b[31m.js', '// note\x1b[0m\n');
  const r = p.flowkit('verify');
  assert.equal(r.json.ok, true);
  assert.ok(!r.stderr.includes('\x1b'), 'no raw ESC on the terminal');
  assert.match(r.stderr, /a\\x1b\[31m\.js:1 \/\/ note\\x1b\[0m/);
  assert.equal(r.json.comments[0].text, '// note\x1b[0m');
});

test('a file replaced by a directory of the same name lists its new comments once', () => {
  const p = project({'foo.js': 'x\n'});
  fs.unlinkSync(path.join(p.root, 'foo.js'));
  p.write('foo.js/index.js', '// note\n');
  assert.deepEqual(
    p.flowkit('verify').json.comments.map(c => `${c.file}:${c.line}`),
    ['foo.js/index.js:1'],
  );
});

test('only #! at column one of the first line is a shebang', () => {
  const p = project({});
  p.write('job.py', 'x = 1\n#! note\n');
  p.write('tool.sh', '  #!/bin/sh\necho\n');
  assert.deepEqual(
    p
      .flowkit('verify')
      .json.comments.map(c => `${c.file}:${c.line}`)
      .sort(),
    ['job.py:2', 'tool.sh:1'],
  );
});

test('the README points to the whole no-comments keep-list', () => {
  const step = read('README.md').slice(read('README.md').indexOf('3. **Implement**'));
  assert.match(step.slice(0, 600), /keep-list/);
});
