// Copies the kit into a project so it works there with no global install: the runtime
// under .flowkit/, skills for Claude Code and Codex, the reviewer agent, the commit hook.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const KIT = path.resolve(__dirname, '..');
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const HOOK_COMMAND = 'node "${CLAUDE_PROJECT_DIR}/.flowkit/bin/flowkit" hook claude-pre-bash';
const START = '<!-- flowkit:start -->';
const END = '<!-- flowkit:end -->';
const POINTER = `${START}
## Building and fixing code

For any feature, fix or refactor, follow the \`flow\` skill (\`.claude/skills/flow\`,
\`.agents/skills/flow\`): size the work, start a run, implement test-first, and let
\`node .flowkit/bin/flowkit verify\` decide whether it is verified. Never claim work is
verified without its exit 0, and do not commit while the active run is unverified.
${END}`;

function listFiles(dir, prefix = '') {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, {withFileTypes: true})
    .flatMap(item =>
      item.isDirectory()
        ? listFiles(path.join(dir, item.name), prefix + item.name + '/')
        : [prefix + item.name],
    );
}

function plan() {
  const files = [];
  const add = (fromDir, toDir) => {
    for (const name of listFiles(path.join(KIT, fromDir)))
      files.push([`${fromDir}/${name}`, `${toDir}/${name}`]);
  };
  add('bin', '.flowkit/bin');
  add('lib', '.flowkit/lib');
  add('third-party', '.flowkit/third-party');
  add('skills', '.claude/skills');
  add('skills', '.agents/skills');
  add('agents', '.claude/agents');
  return files;
}

function mergeSettings(root, report, name) {
  const file = path.join(root, name);
  const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const entries = ((settings.hooks ||= {}).PreToolUse ||= []);
  if (entries.some(entry => (entry.hooks || []).some(hook => hook.command === HOOK_COMMAND))) return;
  entries.push({matcher: 'Bash', hooks: [{type: 'command', command: HOOK_COMMAND, timeout: 120}]});
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(settings, null, 2) + '\n');
  report.changed.push(name);
}

function mergePointer(root, name, report, block = POINTER) {
  const file = path.join(root, name);
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const start = current.indexOf(START),
    end = current.indexOf(END);
  let next;
  if (start >= 0 && end > start) next = current.slice(0, start) + block + current.slice(end + END.length);
  else if (start >= 0 || end >= 0) {
    report.warnings.push(`${name}: unbalanced flowkit markers; left untouched`);
    return;
  } else
    next =
      current +
      (current && !current.endsWith('\n\n') ? (current.endsWith('\n') ? '\n' : '\n\n') : '') +
      block +
      '\n';
  if (next === current) return;
  fs.writeFileSync(file, next);
  report.changed.push(name);
}

// For a repository shared with people who did not choose this kit: the same install,
// hidden from Git through .git/info/exclude, with the hook in the personal settings file
// and no edits to the team's instruction files. The skills' own descriptions are what
// bring them into a session.
function excludeLocally(root, entries, report) {
  const gitDir = require('child_process')
    .spawnSync('git', ['rev-parse', '--git-common-dir'], {cwd: root, encoding: 'utf8'})
    .stdout.trim();
  if (!gitDir) throw Error('init --local needs a Git repository');
  const file = path.join(path.resolve(root, gitDir), 'info/exclude');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const missing = entries.filter(entry => !current.split('\n').includes(entry));
  if (!missing.length) return;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(
    file,
    current + (current && !current.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n',
  );
  report.changed.push('.git/info/exclude');
}

function install(target, {local = false} = {}) {
  const root = fs.realpathSync(target);
  const manifestFile = path.join(root, '.flowkit/install.json');
  const previous = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).files : {};
  const report = {root, changed: [], kept: [], skipped: [], warnings: []};
  const manifest = {};
  // A skill directory that exists and that no previous install of ours wrote into belongs
  // to the project. Installing beside its files would produce a skill that is half theirs.
  const skillDir = to => (to.includes('/skills/') ? to.split('/').slice(0, 3).join('/') : null);
  const foreign = new Set();
  for (const [, to] of plan()) {
    const dir = skillDir(to);
    if (!dir || foreign.has(dir) || !fs.existsSync(path.join(root, dir))) continue;
    if (!Object.keys(previous).some(name => name.startsWith(dir + '/'))) foreign.add(dir);
  }
  report.skipped = [...foreign].sort();

  for (const [from, to] of plan()) {
    if (foreign.has(skillDir(to))) continue;
    const source = fs.readFileSync(path.join(KIT, from));
    const destination = path.join(root, to);
    const wanted = sha(source);
    const current = fs.existsSync(destination) ? sha(fs.readFileSync(destination)) : null;
    // Ours to replace only if absent or still exactly what a previous install wrote.
    if (current !== null && current !== wanted && current !== previous[to]) {
      report.kept.push(to);
      if (previous[to]) manifest[to] = previous[to];
      continue;
    }
    manifest[to] = wanted;
    if (current === wanted) continue;
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.writeFileSync(destination, source, {mode: from.startsWith('bin/') ? 0o755 : 0o644});
    report.changed.push(to);
  }

  mergeSettings(root, report, local ? '.claude/settings.local.json' : '.claude/settings.json');
  if (local) {
    const owned = new Set(['/.flowkit/', '/flowkit.json', '/.claude/settings.local.json']);
    for (const [, to] of plan())
      if (!to.startsWith('.flowkit/') && !foreign.has(skillDir(to)))
        owned.add('/' + (to.includes('/skills/') ? to.split('/').slice(0, 3).join('/') + '/' : to));
    excludeLocally(root, [...owned], report);
  } else {
    // AGENTS.md is the single source, read by Codex and by Claude Code (v2.1.277+). Claude
    // Code ignores it when the project has a CLAUDE.md, so an existing one gets an import —
    // never a second copy of the text, and never a new CLAUDE.md that would hide AGENTS.md.
    mergePointer(root, 'AGENTS.md', report);
    for (const [name, target] of [
      ['CLAUDE.md', '@AGENTS.md'],
      ['.claude/CLAUDE.md', '@../AGENTS.md'],
    ]) {
      const file = path.join(root, name);
      if (!fs.existsSync(file)) continue;
      const text = fs.readFileSync(file, 'utf8');
      const imported = text.split('\n').some(line => /^@(\.\.?\/)*AGENTS\.md\s*$/.test(line.trim()));
      if (imported && !text.includes(START)) continue;
      mergePointer(root, name, report, `${START}\n${target}\n${END}`);
    }
  }
  if (!fs.existsSync(path.join(root, 'flowkit.json'))) {
    fs.writeFileSync(path.join(root, 'flowkit.json'), JSON.stringify({regress: []}, null, 2) + '\n');
    report.changed.push('flowkit.json');
  }
  const serialized = JSON.stringify({version: 1, files: manifest}, null, 2) + '\n';
  if (!fs.existsSync(manifestFile) || fs.readFileSync(manifestFile, 'utf8') !== serialized) {
    fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
    fs.writeFileSync(manifestFile, serialized);
  }
  if (report.skipped.length)
    report.warnings.push('Skills that already existed under the same name were left to the project');
  if (report.kept.length)
    report.warnings.push(
      'Locally edited files were kept; delete one and re-run init to take the kit version',
    );
  return report;
}

module.exports = {install};
