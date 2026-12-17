// Copies the kit into a project so it works there with no global install: the runtime
// under .flowkit/, skills for Claude Code and Codex, the reviewer agent, the commit hook.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const {spawnSync} = require('child_process');

const KIT = path.resolve(__dirname, '..');

// The kit's code is CommonJS, and Node takes the module system from the nearest
// package.json: in a project whose own manifest says `"type": "module"`, every file under
// .flowkit/ loads as an ES module and `require` throws on bin/flowkit's first line, before
// anything runs. So the kit carries a manifest of its own. Made here rather than copied:
// the kit's root package.json is its npm manifest and has no business in a project's tree.
const KIT_MANIFEST = {source: 'kit-manifest', content: '{"type": "commonjs"}\n'};
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
// Both runtimes speak the same PreToolUse protocol (Bash command on stdin, exit 2 blocks
// with stderr as the reason), so one adapter serves both. Claude Code exposes the project
// directory; Codex runs hook commands from the session cwd and has no such variable.
// The kit is found through Git, not through a fixed path: a worktree shares the main
// checkout's .git — so it inherits the hook — but a local install's files are excluded
// from Git and never reach it. `git rev-parse --git-common-dir` is the main checkout's
// .git from anywhere in the repository; the kit sits beside it. Outside a repository,
// or where the kit is absent, the hook exits 0 so a command never fails on our account.
const HOOK_SHELL = runtime =>
  `k="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"; k="\${k%/.git}/.flowkit/bin/flowkit"; ` +
  `[ -f "$k" ] && exec node "$k" hook pre-bash; exit 0`;
const CLAUDE_HOOK = HOOK_SHELL('claude');
const CODEX_HOOK = HOOK_SHELL('codex');
// The instructions each runtime reads in every repository, from the developer's own home.
// A per-developer install is in nobody else's checkout, so that is where its pointer
// belongs: the team's tree says nothing about a kit the team does not have, and the agent
// is still told about the flow in every repository that does have one.
const GLOBAL_INSTRUCTIONS = {
  claude: ['CLAUDE_CONFIG_DIR', '.claude', 'CLAUDE.md'],
  codex: ['CODEX_HOME', '.codex', 'AGENTS.md'],
};
const globalInstructions = runtime => {
  const [variable, dir, name] = GLOBAL_INSTRUCTIONS[runtime];
  return path.join(process.env[variable] || path.join(os.homedir(), dir), name);
};

// `git worktree add` checks out the branch and nothing else: a local install is invisible
// to Git, so the new worktree has no kit, no skills and no hook. This closes that in Git
// itself rather than in one runtime's session hook, because the worktree may be created by
// the other runtime, by an IDE or by git on a terminal — and whoever opens it next would
// otherwise work with no flow at all. Git runs post-checkout in the new worktree, so the
// same question the pre-bash hook asks works here: this is a linked worktree when its own
// git dir is not the common one, and the install sits beside the main worktree.
const WORKTREE_HOOK_MARK = 'flowkit:worktree-init';
const WORKTREE_HOOK = `#!/bin/sh
# ${WORKTREE_HOOK_MARK} — a new worktree gets the kit without anyone remembering to run
# init. Every other checkout is a no-op, and nothing here can fail a git command.
w="$(git rev-parse --show-toplevel 2>/dev/null)"
g="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)"
d="$(git rev-parse --path-format=absolute --git-dir 2>/dev/null)"
m="$(git worktree list --porcelain 2>/dev/null | sed -n '1s/^worktree //p')"
if [ -n "$w" ] && [ -n "$m" ] && [ "$d" != "$g" ] && [ ! -e "$w/.flowkit" ] &&
  [ -f "$m/.flowkit/bin/flowkit" ]; then
  node "$m/.flowkit/bin/flowkit" init "$w" >/dev/null 2>&1
fi
exit 0
`;

// Where Git looks for hooks is a per-clone setting, so ours is never shared with the team —
// but a repository that moved its hooks (husky, lefthook) has put them in a directory it
// does share, and writing there would be writing into the team's tree. Then the gap is
// reported instead: the runtime session hooks still cover their own sessions.
function installWorktreeHook(root, report) {
  const run = args => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  const common = run(['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout?.trim();
  if (!common) return;
  const moved = run(['config', '--get', 'core.hooksPath']).stdout?.trim();
  if (moved) {
    report.warnings.push(
      `core.hooksPath points at ${moved}, a directory Git shares with the team, so the hook that gives ` +
        'a new worktree the kit was not installed: run `flowkit init` in a new worktree, or let the ' +
        "runtime's session hook do it",
    );
    return;
  }
  const file = path.join(common, 'hooks', 'post-checkout');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  if (current !== null && !current.includes(WORKTREE_HOOK_MARK)) {
    report.warnings.push(
      "kept the repository's own post-checkout hook: a new worktree does not get the kit by itself — " +
        'add the line from `flowkit init --help`, or run `flowkit init` in the worktree',
    );
    return;
  }
  if (current === WORKTREE_HOOK) {
    report.worktreeHook = 'in place';
    return;
  }
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, WORKTREE_HOOK, {mode: 0o755});
  fs.chmodSync(file, 0o755);
  report.worktreeHook = current === null ? 'installed' : 'updated';
}

// Commands earlier installs wrote; recognised so a reinstall upgrades them in place.
const LEGACY_HOOKS = [
  'node "\${CLAUDE_PROJECT_DIR}/.flowkit/bin/flowkit" hook claude-pre-bash',
  'node "\${CLAUDE_PROJECT_DIR}/.flowkit/bin/flowkit" hook pre-bash',
  'node .flowkit/bin/flowkit hook pre-bash',
];
const START = '<!-- flowkit:start -->';
const END = '<!-- flowkit:end -->';
const POINTER = `${START}
## Building and fixing code

For any feature, fix or refactor, follow the \`flow\` skill (\`.claude/skills/flow\`,
\`.agents/skills/flow\`): size the work, start a run, implement test-first, and let
\`node .flowkit/bin/flowkit verify\` decide whether it is verified. Never claim work is
verified without its exit 0, and do not commit while the active run is unverified.
${END}`;

const RUNTIME_SKILL_DIRS = {
  claude: '.claude/skills',
  codex: '.agents/skills',
};
const skillManifest = () => JSON.parse(fs.readFileSync(path.join(KIT, 'skills.json'), 'utf8')).skills;

// The installed copy of the kit carries no skills/ directory — the skills go to the
// runtimes' own directories — so it cannot compare a project's copy against the kit's
// files. The manifest it does carry records each kit file's hash instead; the source
// repository's skills.json has no such field and the directory is used there.
function skillFileHashes(name) {
  const dir = path.join(KIT, 'skills', name);
  return Object.fromEntries(
    listFiles(dir)
      .filter(file => !file.startsWith('agents/'))
      .map(file => [file, sha(fs.readFileSync(path.join(dir, file)))]),
  );
}
function installedManifest() {
  const manifest = JSON.parse(fs.readFileSync(path.join(KIT, 'skills.json'), 'utf8'));
  manifest.skills = manifest.skills.map(skill => ({
    ...skill,
    files: skill.files || skillFileHashes(skill.name),
  }));
  return Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
}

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
  files.push(['skills.json', '.flowkit/skills.json']);
  files.push([KIT_MANIFEST.source, '.flowkit/package.json']);
  // skills.json is the list of what ships; a directory that is not declared is not installed.
  for (const {name} of skillManifest())
    for (const base of Object.values(RUNTIME_SKILL_DIRS)) add(`skills/${name}`, `${base}/${name}`);
  add('agents', '.claude/agents');
  return files;
}

// For each declared skill and runtime: installed as shipped, edited by the project, the
// project's own skill of the same name (never touched), or missing.
function skillStatus(target) {
  const root = fs.realpathSync(target);
  const manifestFile = path.join(root, '.flowkit/install.json');
  const installed = fs.existsSync(manifestFile)
    ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).files
    : {};
  const state = dir => {
    if (!fs.existsSync(path.join(root, dir))) return 'missing';
    const ours = Object.keys(installed).filter(name => name.startsWith(dir + '/'));
    if (!ours.length) return 'project';
    const intact = ours.every(name => {
      const file = path.join(root, name);
      return fs.existsSync(file) && sha(fs.readFileSync(file)) === installed[name];
    });
    return intact ? 'installed' : 'edited';
  };
  // A project that keeps its own copy of a kit skill is never touched, but it should know
  // when that copy and the kit's version have drifted apart: the files whose content
  // differs, compared against the kit directory, runtime metadata aside.
  const differsFromKit = (name, dirs) => {
    const declared = skillManifest().find(skill => skill.name === name)?.files;
    const kitHashes =
      declared || (fs.existsSync(path.join(KIT, 'skills', name)) ? skillFileHashes(name) : null);
    if (!kitHashes) return null;
    const differing = new Set();
    for (const dir of dirs)
      for (const [file, hash] of Object.entries(kitHashes)) {
        const theirs = path.join(root, dir, file);
        if (!fs.existsSync(theirs) || sha(fs.readFileSync(theirs)) !== hash) differing.add(file);
      }
    return differing.size ? [...differing].sort() : false;
  };
  return {
    skills: skillManifest().map(({name, role, origin, version, when}) => {
      const perRuntime = Object.fromEntries(
        Object.entries(RUNTIME_SKILL_DIRS).map(([runtime, base]) => [runtime, state(`${base}/${name}`)]),
      );
      const projectDirs = Object.entries(RUNTIME_SKILL_DIRS)
        .filter(([runtime]) => perRuntime[runtime] === 'project')
        .map(([, base]) => `${base}/${name}`);
      return {
        name,
        role,
        origin: version ? `${origin}@${version}` : origin,
        when,
        ...perRuntime,
        ...(projectDirs.length ? {differsFromKit: differsFromKit(name, projectDirs)} : {}),
      };
    }),
  };
}

function mergeSettings(root, report, name, command) {
  const file = path.join(root, name);
  const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const entries = ((settings.hooks ||= {}).PreToolUse ||= []);
  // An earlier install wrote the adapter under its old name; upgrade it in place.
  let changed = false;
  for (const entry of entries)
    for (const hook of entry.hooks || [])
      if (LEGACY_HOOKS.includes(hook.command)) {
        hook.command = command;
        changed = true;
      }
  if (!changed) {
    if (entries.some(entry => (entry.hooks || []).some(hook => hook.command === command))) return;
    entries.push({
      matcher: 'Bash',
      hooks: [{type: 'command', command, timeout: 120}],
    });
  }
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
  const gitDir = spawnSync('git', ['rev-parse', '--git-common-dir'], {
    cwd: root,
    encoding: 'utf8',
  }).stdout.trim();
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

// Whether the kit should stay out of the team's tree. Nothing in a repository says
// "shared" outright, so two pieces of evidence are read: who commits, and whether anyone
// else can clone it. More than one author settles it. A thin history does not — a new
// repository in a team's organisation has one author and no commits on its first day —
// and there the remote decides, because installing into the tree writes files other
// people will pull (AGENTS.md, .claude/settings.json) while a local install writes
// nothing they can see. The cautious reading is the default; `--shared` is how a team
// opts in.
function detectShared(root) {
  const run = args => spawnSync('git', args, {cwd: root, encoding: 'utf8'});
  const authors = run(['log', '-200', '--format=%ae']);
  const remote = run(['remote']).stdout.trim().split('\n').filter(Boolean).length > 0;
  const distinct = new Set((authors.stdout || '').split('\n').filter(Boolean));
  if (authors.status === 0 && distinct.size > 1)
    return {local: true, reason: `${distinct.size} authors in recent history`};
  const history =
    authors.status !== 0 ? 'not a Git history' : distinct.size ? 'one author so far' : 'no commits yet';
  if (remote) return {local: true, reason: `${history}, and a remote others can clone`};
  return {local: false, reason: `${history}, and no remote`};
}

// A first flowkit.json from what the project already runs. Check-mode commands only —
// never build, format or fix — so a verification cannot rewrite the project.
function proposeConfig(root) {
  const exists = name => fs.existsSync(path.join(root, name));
  const pkgFile = path.join(root, 'package.json');
  if (exists('package.json')) {
    const scripts = JSON.parse(fs.readFileSync(pkgFile, 'utf8')).scripts || {};
    const pm = exists('pnpm-lock.yaml')
      ? 'pnpm'
      : exists('yarn.lock')
        ? 'yarn'
        : exists('bun.lockb') || exists('bun.lock')
          ? 'bun'
          : 'npm';
    const regress = [];
    // A verification must only observe the project. A script that carries --fix or
    // --write rewrites it, so it is never proposed; eslint is proposed in check mode.
    const rewrites = name => /--fix\b|--write\b/.test(scripts[name] || '');
    for (const name of ['typecheck', 'type-check', 'tsc'])
      if (scripts[name] && !rewrites(name)) regress.push([pm, 'run', name]);
    if (scripts.lint && !rewrites('lint')) regress.push([pm, 'run', 'lint']);
    else if (/\beslint\b/.test(scripts.lint || '')) {
      const globs = (scripts.lint.match(/"[^"]+"|'[^']+'|\S+/g) || [])
        .filter(part => !/^(eslint|--\S+|-\S)$/.test(part) && !/eslint$/.test(part))
        .map(part => part.replace(/^["']|["']$/g, ''));
      regress.push(['npx', 'eslint', ...(globs.length ? globs : ['.'])]);
    }
    if (scripts.test && !rewrites('test')) regress.push([pm, 'test']);
    return {
      regress,
      note: regress.length
        ? `from package.json scripts (${pm})`
        : 'no typecheck/lint/test script in package.json',
    };
  }
  if (exists('pyproject.toml') || exists('pytest.ini') || exists('setup.cfg')) {
    const runner = exists('uv.lock')
      ? ['uv', 'run', 'pytest']
      : exists('poetry.lock')
        ? ['poetry', 'run', 'pytest']
        : ['python', '-m', 'pytest'];
    return {regress: [runner], note: 'pytest via the project environment'};
  }
  if (exists('go.mod'))
    return {
      regress: [
        ['go', 'vet', './...'],
        ['go', 'test', './...'],
      ],
      note: 'Go module',
    };
  if (exists('Cargo.toml')) return {regress: [['cargo', 'test']], note: 'Cargo project'};
  if (exists('mvnw')) return {regress: [['./mvnw', '-q', 'test']], note: 'Maven wrapper'};
  if (exists('gradlew')) return {regress: [['./gradlew', 'test']], note: 'Gradle wrapper'};
  return {
    regress: [],
    note: 'no recognised test setup; add the project check commands to regress',
  };
}

// A project skill only one runtime can see is bridged with a relative symlink, so there
// stays one source and the other runtime finds it under its own directory.
function bridgeSkills(root, report) {
  const bridged = [];
  for (const skill of projectSkills(root)) {
    for (const [runtime, base] of Object.entries(RUNTIME_SKILL_DIRS)) {
      if (skill[runtime]) continue;
      const other = Object.entries(RUNTIME_SKILL_DIRS).find(([r]) => r !== runtime)[1];
      const source = path.join(root, other, skill.name);
      const link = path.join(root, base, skill.name);
      if (!fs.existsSync(source) || fs.existsSync(link)) continue;
      fs.mkdirSync(path.dirname(link), {recursive: true});
      fs.symlinkSync(path.relative(path.dirname(link), source), link, 'dir');
      bridged.push(`${base}/${skill.name}`);
    }
  }
  report.bridged = bridged.sort();
  if (bridged.length) report.changed.push(...bridged);
  return bridged;
}

const isFileAt = at => {
  try {
    return fs.statSync(at).isFile();
  } catch {
    return false;
  }
};

function trackedFiles(root) {
  const result = spawnSync(
    'git',
    ['ls-files', '-z', '--', '.flowkit', 'flowkit.json', '.claude', '.agents', '.codex'],
    {cwd: root, encoding: 'utf8'},
  );
  return result.status === 0 ? result.stdout.split('\0').filter(Boolean) : [];
}

function isTrackedIn(root) {
  const files = trackedFiles(root);
  return unit => files.some(file => file === unit || file.startsWith(unit + '/'));
}

// Same files, same bytes: a link in place of this shows a reader exactly what is there now.
function sameContent(a, b) {
  const one = fs.lstatSync(a, {throwIfNoEntry: false});
  const two = fs.lstatSync(b, {throwIfNoEntry: false});
  if (!one || !two || one.isDirectory() !== two.isDirectory()) return false;
  if (!one.isDirectory()) return fs.readFileSync(a).equals(fs.readFileSync(b));
  const here = listFiles(a).sort();
  const there = listFiles(b).sort();
  return (
    here.join('\n') === there.join('\n') &&
    here.every(name => fs.readFileSync(path.join(a, name)).equals(fs.readFileSync(path.join(b, name))))
  );
}

// The install manifest records every file the kit wrote here and its hash. A unit whose
// files are all still as recorded, with nothing added beside them, is the kit's own copy —
// older than the install, maybe, but nobody's work. install.json is the record, not a
// recorded file.
function kitWrote(root, unit, manifest) {
  const recorded = Object.keys(manifest).filter(name => name === unit || name.startsWith(unit + '/'));
  if (!recorded.length) return false;
  const at = path.join(root, unit);
  const present = (
    fs.lstatSync(at).isDirectory() ? listFiles(at).map(name => `${unit}/${name}`) : [unit]
  ).filter(name => name !== '.flowkit/install.json');
  return (
    present.length === recorded.length &&
    recorded.every(name => {
      const file = path.join(root, name);
      return fs.existsSync(file) && sha(fs.readFileSync(file)) === manifest[name];
    })
  );
}

const resolved = at => {
  try {
    return fs.realpathSync(at);
  } catch {
    return null;
  }
};

const OWNER = {absent: 'absent', linked: 'linked', own: 'own', ours: 'ours', theirs: 'theirs'};

function ownership(root, main, unit, manifest, isTracked) {
  const here = fs.lstatSync(path.join(root, unit), {throwIfNoEntry: false});
  if (isTracked(unit)) return OWNER.own;
  if (!here) return OWNER.absent;
  if (here.isSymbolicLink()) {
    const to = resolved(path.join(root, unit));
    // A link of ours that no longer resolves (the install moved) is ours to remake.
    if (to === null) return OWNER.ours;
    if (to === resolved(path.join(main, unit))) return OWNER.linked;
    return to.startsWith(resolved(root) + path.sep) ? OWNER.own : OWNER.theirs;
  }
  return sameContent(path.join(root, unit), path.join(main, unit)) || kitWrote(root, unit, manifest)
    ? OWNER.ours
    : OWNER.theirs;
}

// One link per unit a person would recognise: the kit, each skill, the config, the hooks.
// Units the kit ships plus whatever skills the main checkout has, so a project's own
// skills reach the worktree too.
function linkUnits(root, main, report) {
  const own = ['.flowkit', 'flowkit.json', '.claude/settings.local.json', '.codex/hooks.json'];
  const units = new Set(own);
  for (const [, to] of plan())
    units.add(
      to.includes('/skills/')
        ? to.split('/').slice(0, 3).join('/')
        : to.startsWith('.flowkit/')
          ? '.flowkit'
          : to,
    );
  for (const base of Object.values(RUNTIME_SKILL_DIRS))
    if (fs.existsSync(path.join(main, base)))
      for (const name of fs.readdirSync(path.join(main, base))) units.add(`${base}/${name}`);

  const linked = [];
  const relinked = [];
  const isTracked = isTrackedIn(root);
  // Read before the loop: .flowkit is one of the units, and a link replaces it halfway
  // through.
  const manifestFile = path.join(root, '.flowkit/install.json');
  const manifest =
    !fs.lstatSync(path.join(root, '.flowkit'), {throwIfNoEntry: false})?.isSymbolicLink() &&
    fs.existsSync(manifestFile)
      ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).files
      : {};
  for (const unit of [...units].sort()) {
    const source = path.join(main, unit);
    const destination = path.join(root, unit);
    if (!fs.existsSync(source)) continue;
    const owner = ownership(root, main, unit, manifest, isTracked);
    if (owner === OWNER.linked) continue;
    if (owner === OWNER.own) {
      report.skipped.push(unit);
      continue;
    }
    if (owner === OWNER.theirs) {
      report.kept.push(unit);
      continue;
    }
    if (owner === OWNER.ours) {
      fs.rmSync(destination, {recursive: true, force: true});
      relinked.push(unit);
    }
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.symlinkSync(path.relative(path.dirname(destination), source), destination);
    report.changed.push(unit);
    linked.push(unit);
  }
  report.relinked = relinked;
  if (report.kept.length)
    report.warnings.push(
      `kept the worktree's own ${report.kept.join(', ')}: delete one and re-run init to link it to the install`,
    );
  // The exclude file is shared with the main worktree, but its entries end in `/` to name
  // directories, and here the same paths are symlinks — which Git sees as files, so those
  // patterns miss them and every worktree would show them as untracked. Add the
  // directory-less form, and only for what the install itself wrote: there it matches
  // exactly what the main worktree already excludes. A skill the project owns is linked
  // here as well, but its path never goes in that file — it would stop appearing in `git
  // status` in a checkout that never asked for a worktree, and it is its author's to
  // commit.
  const installed = Object.keys(
    fs.existsSync(path.join(main, '.flowkit/install.json'))
      ? JSON.parse(fs.readFileSync(path.join(main, '.flowkit/install.json'), 'utf8')).files
      : {},
  );
  excludeLocally(
    root,
    [...units]
      .filter(
        unit => own.includes(unit) || installed.some(name => name === unit || name.startsWith(unit + '/')),
      )
      .sort()
      .map(unit => '/' + unit),
    report,
  );
  return linked;
}

// Worktrees already linked to this install are kept in step, so a kit that gains a skill
// does not leave them one skill behind and nobody has to remember which worktrees exist.
// Only those already linked here: a worktree deliberately left without the kit stays
// without it.
function syncLinkedWorktrees(root, report) {
  const list = spawnSync('git', ['worktree', 'list', '--porcelain'], {cwd: root, encoding: 'utf8'});
  if (list.status !== 0) return;
  const synced = [];
  for (const block of list.stdout.split('\n\n')) {
    const lines = block.split('\n');
    if (!lines[0].startsWith('worktree ') || lines.some(line => line.startsWith('prunable'))) continue;
    const other = lines[0].slice('worktree '.length);
    if (other === root) continue;
    const kit = path.join(other, '.flowkit');
    const stat = fs.lstatSync(kit, {throwIfNoEntry: false});
    // No kit there: a worktree deliberately left without it stays without it.
    if (!stat) continue;
    if (stat.isSymbolicLink()) {
      if (resolved(kit) !== path.join(root, '.flowkit')) continue;
    } else if (!fs.existsSync(path.join(kit, 'install.json')) || isTrackedIn(other)('.flowkit'))
      // Not our copy at all, or one that arrived with the branch: not ours to touch.
      continue;
    const to = {changed: [], kept: [], skipped: [], warnings: []};
    const added = linkUnits(other, root, to);
    if (added.length) synced.push(`${other} (+${added.length})`);
  }
  if (synced.length) report.worktrees = synced;
}

// A linked worktree checks out the same branch, but a local install is invisible to Git:
// the kit, the skills and flowkit.json are simply not there, and an agent working in the
// worktree has no flow at all. Link to the main worktree's copy instead of installing a
// second one, so one upgrade reaches every worktree and the evidence stays per-worktree
// (the store is under this worktree's own git dir).
function linkToMainWorktree(root, report) {
  const run = args => {
    const result = spawnSync('git', args, {cwd: root, encoding: 'utf8'});
    return result.status === 0 ? result.stdout.trim() : '';
  };
  const gitDir = run(['rev-parse', '--path-format=absolute', '--git-dir']);
  const common = run(['rev-parse', '--path-format=absolute', '--git-common-dir']);
  if (!gitDir || !common || gitDir === common) return null;
  // The main worktree is the first entry Git lists.
  const main = (run(['worktree', 'list', '--porcelain']).split('\n')[0] || '').replace(/^worktree /, '');
  if (!main || main === root || !fs.existsSync(path.join(main, '.flowkit/bin/flowkit'))) return null;
  // An install committed to the tree arrives with the branch — Git tracks it — so this
  // worktree has its own copy and wants the ordinary upgrade. A symlink means it is already
  // linked, and linking again is how a re-run stays idempotent: installing over it would
  // write through the link into the main worktree. An untracked copy is what an older init
  // left behind, before linking existed; linkUnits adopts it.
  const here = fs.lstatSync(path.join(root, '.flowkit'), {throwIfNoEntry: false});
  if (here && !here.isSymbolicLink() && isTrackedIn(root)('.flowkit')) return null;

  linkUnits(root, main, report);
  report.linkedTo = main;
  report.local = true;
  report.localReason = `linked worktree of ${main}`;
  return report;
}

function install(target, {local, shared = false} = {}) {
  const root = fs.realpathSync(target);
  const detected = detectShared(root);
  if (shared) local = false;
  else if (local === undefined) local = detected.local;
  const manifestFile = path.join(root, '.flowkit/install.json');
  const previous = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')).files : {};
  const report = {
    root,
    local,
    localReason: shared
      ? 'requested --shared'
      : local && !detected.local
        ? 'requested --local'
        : detected.reason,
    changed: [],
    kept: [],
    skipped: [],
    bridged: [],
    warnings: [],
  };
  const linked = shared ? null : linkToMainWorktree(root, report);
  if (linked) return linked;
  // An installed copy carries the runtime but not the `skills/` payload it was installed
  // from, so a plan made from it names no skill at all: the manifest would be rewritten
  // without one, and from then on the kit reads every skill on disk as the project's, never
  // upgrades it again, and no longer hides it from Git in a worktree. Linking a worktree
  // runs from this same copy and asks nothing of the payload, which is why this sits after
  // that and not at the top.
  if (!fs.existsSync(path.join(KIT, 'skills')))
    throw Error(
      `${path.join(KIT, 'bin/flowkit')} is an installed copy of the kit and carries no skills: ` +
        'run `flowkit init` from the kit checkout instead',
    );
  const manifest = {};
  const skillDir = to => (to.includes('/skills/') ? to.split('/').slice(0, 3).join('/') : null);
  const foreign = new Set();
  const planned = new Map([...plan()].map(([from, to]) => [to, from]));
  const tracked = trackedFiles(root);
  const shippedSha = file =>
    planned.has(file) ? sha(fs.readFileSync(path.join(KIT, planned.get(file)))) : null;
  const committedByProject = dir =>
    tracked.some(file => {
      if (!file.startsWith(dir + '/') || !isFileAt(path.join(root, file))) return false;
      const current = sha(fs.readFileSync(path.join(root, file)));
      const lastWritten = previous[file];
      return current !== lastWritten && current !== shippedSha(file);
    });
  for (const [, to] of plan()) {
    const dir = skillDir(to);
    if (!dir || foreign.has(dir) || !fs.existsSync(path.join(root, dir))) continue;
    if (!Object.keys(previous).some(name => name.startsWith(dir + '/')) || committedByProject(dir))
      foreign.add(dir);
  }
  report.skipped = [...foreign].sort();

  for (const [from, to] of plan()) {
    if (foreign.has(skillDir(to))) continue;
    const source =
      from === 'skills.json'
        ? installedManifest()
        : from === KIT_MANIFEST.source
          ? Buffer.from(KIT_MANIFEST.content)
          : fs.readFileSync(path.join(KIT, from));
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
    fs.writeFileSync(destination, source, {
      mode: from.startsWith('bin/') ? 0o755 : 0o644,
    });
    report.changed.push(to);
  }

  mergeSettings(root, report, local ? '.claude/settings.local.json' : '.claude/settings.json', CLAUDE_HOOK);
  // Codex has no local/personal settings file: the hook goes to .codex/hooks.json either
  // way, and --local hides it through the exclude file like everything else.
  mergeSettings(root, report, '.codex/hooks.json', CODEX_HOOK);
  report.warnings.push(
    'Codex runs project hooks only after you trust them once: open Codex in this project and run /hooks.',
  );
  const bridged = bridgeSkills(root, report);
  if (local) {
    const owned = new Set([
      '/.flowkit/',
      '/flowkit.json',
      '/.claude/settings.local.json',
      '/.codex/hooks.json',
    ]);
    for (const [, to] of plan())
      if (!to.startsWith('.flowkit/') && !foreign.has(skillDir(to)))
        owned.add('/' + (to.includes('/skills/') ? to.split('/').slice(0, 3).join('/') + '/' : to));
    for (const link of bridged) owned.add('/' + link);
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
    const proposal = proposeConfig(root);
    fs.writeFileSync(
      path.join(root, 'flowkit.json'),
      JSON.stringify({regress: proposal.regress}, null, 2) + '\n',
    );
    report.changed.push('flowkit.json');
    report.proposedConfig = proposal.note;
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
  installWorktreeHook(root, report);
  syncLinkedWorktrees(root, report);
  return report;
}

// The project's own skills: everything under a runtime's skill directory that this kit did
// not install. A skill only helps if the runtime in use can see it and its description
// lets it trigger, so both are checked; and one that does the same job as a kit skill is
// named, because the project's version is the one that should be used.
function frontmatter(file) {
  const text = fs.readFileSync(file, 'utf8');
  const block = text.startsWith('---') ? text.slice(3, text.indexOf('\n---', 3)) : '';
  const lines = block.split('\n');
  const at = lines.findIndex(line => /^description:/.test(line));
  if (at < 0) return {description: ''};
  let value = lines[at].replace(/^description:\s*/, '').trim();
  // Folded or literal block scalars continue on the indented lines that follow.
  if (/^[>|][+-]?$/.test(value) || !value) {
    const rest = [];
    for (const line of lines.slice(at + 1)) {
      if (!/^\s+\S/.test(line)) break;
      rest.push(line.trim());
    }
    value = rest.join(' ');
  }
  return {description: value.replace(/^["']|["']$/g, '')};
}

function projectSkills(target) {
  const root = fs.realpathSync(target);
  const kit = skillStatus(root).skills;
  const found = new Map();
  for (const [runtime, base] of Object.entries(RUNTIME_SKILL_DIRS)) {
    const dir = path.join(root, base);
    if (!fs.existsSync(dir)) continue;
    for (const item of fs.readdirSync(dir, {withFileTypes: true})) {
      const file = path.join(dir, item.name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const shipped = kit.find(skill => skill.name === item.name);
      if (shipped && shipped[runtime] !== 'project') continue;
      const entry = found.get(item.name) || {
        name: item.name,
        claude: false,
        codex: false,
        description: '',
      };
      entry[runtime] = true;
      entry.description ||= frontmatter(file).description;
      found.set(item.name, entry);
    }
  }
  const sameJob = name =>
    skillManifest().find(skill => skill.name === name || (skill.covers || []).includes(name))?.name;
  return [...found.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(entry => {
      const issues = [];
      if (!entry.claude)
        issues.push('Claude Code cannot see it: it is only under .agents/skills, which Claude does not read');
      if (!entry.codex) issues.push('Codex cannot see it: it is only under .claude/skills');
      if (!entry.description) issues.push('no description, so it never triggers on its own');
      return {
        ...entry,
        description: entry.description.slice(0, 160),
        sameJobAs: sameJob(entry.name),
        issues,
      };
    });
}

// The instruction files a project has and which runtime actually reads each. Claude
// Code reads AGENTS.md only when there is no CLAUDE.md (or when CLAUDE.md imports it);
// Codex reads AGENTS.md and nothing under .claude/. A file that holds only the flowkit
// pointer carries no conventions, so a runtime left with it alone works blind.
function guidance(target) {
  const root = fs.realpathSync(target);
  const read = name =>
    fs.existsSync(path.join(root, name)) ? fs.readFileSync(path.join(root, name), 'utf8') : null;
  const stripPointer = text => text.replace(new RegExp(START + '[\\s\\S]*?' + END, 'g'), '');
  const hasConventions = text =>
    text !== null &&
    stripPointer(text)
      .replace(/^\s*@\S+\s*$/gm, '')
      .replace(/^#[^\n]*$/gm, '')
      .trim().length > 0;
  const importsAgents = text => text !== null && /^@(\.\.?\/)*AGENTS\.md\s*$/m.test(text);
  const files = {};
  for (const name of ['AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md']) {
    const text = read(name);
    files[name] = {exists: text !== null, conventions: hasConventions(text)};
  }
  const rulesDir = path.join(root, '.claude/rules');
  const rules = fs.existsSync(rulesDir) ? fs.readdirSync(rulesDir).filter(f => f.endsWith('.md')) : [];
  files['.claude/rules/'] = {exists: rules.length > 0, conventions: rules.length > 0};

  // Read by every session in every project, from the developer's home: not the repository's
  // conventions, but the one place a local install can be named without touching the tree.
  const globals = Object.fromEntries(
    Object.keys(GLOBAL_INSTRUCTIONS).map(runtime => {
      const at = globalInstructions(runtime);
      const text = fs.existsSync(at) ? fs.readFileSync(at, 'utf8') : null;
      return [
        runtime,
        {
          at: at.startsWith(os.homedir()) ? '~' + at.slice(os.homedir().length) : at,
          exists: text !== null,
          namesKit: /flowkit/i.test(text || ''),
        },
      ];
    }),
  );
  const claudeMd = ['CLAUDE.md', '.claude/CLAUDE.md', 'CLAUDE.local.md'].filter(name => files[name].exists);
  const readBy = {claude: [], codex: []};
  if (files['AGENTS.md'].exists) readBy.codex.push('AGENTS.md');
  if (claudeMd.length) {
    readBy.claude.push(...claudeMd);
    if (claudeMd.some(name => importsAgents(read(name))) && files['AGENTS.md'].exists)
      readBy.claude.push('AGENTS.md');
  } else if (files['AGENTS.md'].exists) readBy.claude.push('AGENTS.md');
  if (rules.length) readBy.claude.push('.claude/rules/');

  const issues = [];
  for (const runtime of ['claude', 'codex']) {
    const seen = readBy[runtime];
    const withConventions = seen.filter(name => files[name].conventions);
    if (!seen.length)
      issues.push(
        `${runtime === 'claude' ? 'Claude Code' : 'Codex'} finds no instruction file at all: it works with no conventions`,
      );
    else if (!withConventions.length)
      issues.push(
        `${runtime === 'claude' ? 'Claude Code' : 'Codex'} reads ${seen.join(', ')} but finds no conventions there beyond the flowkit pointer: it works with no conventions`,
      );
  }
  if (files['AGENTS.md'].conventions && claudeMd.length && !readBy.claude.includes('AGENTS.md'))
    issues.push(
      `${claudeMd[0]} hides AGENTS.md from Claude Code: add a line \`@AGENTS.md\` to it (or move the conventions there)`,
    );
  if (rules.length && !readBy.codex.some(name => files[name].conventions))
    issues.push(
      `Codex does not read .claude/rules/ (${rules.join(', ')}): the conventions there reach Claude Code only — move them to AGENTS.md`,
    );
  // An install nothing names is an install nobody uses: every skill can be in place and
  // every agent still work without the flow, because no file they read mentions it. A
  // shared install writes the pointer itself; a local one cannot — its files are in nobody
  // else's checkout — so the gap is reported instead of edited into a team file.
  const named = name =>
    /flowkit/i.test(
      (name === '.claude/rules/'
        ? rules.map(file => read(`.claude/rules/${file}`)).join('\n')
        : read(name)) || '',
    );
  const blind = ['claude', 'codex'].filter(
    runtime => readBy[runtime].length && !readBy[runtime].some(named) && !globals[runtime].namesKit,
  );
  if (blind.length && fs.existsSync(path.join(root, '.flowkit/bin/flowkit')))
    issues.push(
      `The kit is installed but nothing ${blind
        .map(runtime => (runtime === 'claude' ? 'Claude Code' : 'Codex'))
        .join(' or ')} reads names the \`flow\` skill, so an agent here never enters it: name it in ` +
        `${blind.map(runtime => globals[runtime].at).join(' and ')}, which is read in every ` +
        'repository and belongs to you, or add a "Building and fixing code" section to AGENTS.md — ' +
        "conditional on `.flowkit/` existing, since a local install is in nobody else's checkout",
    );
  // Working without conventions is usually not a missing file but a misplaced commit: the
  // config was committed on whatever branch was checked out, and changing branch takes it
  // away silently. Say where it went, so the fix is one cherry-pick instead of a rewrite.
  if (issues.some(issue => issue.endsWith('no conventions')))
    for (const name of ['AGENTS.md', 'CLAUDE.md']) {
      if (files[name].exists) continue;
      const found = onOtherBranches(root, name);
      if (found)
        issues.push(
          `${name} is not on this branch but exists on ${found.branches.join(', ')}: ` +
            `a config commit stays on the branch it was made on — \`git cherry-pick ${found.commit}\` to bring it here`,
        );
    }
  return {files, readBy, globals, issues};
}

// Branches whose tree holds `name`, and the commit on the first of them that last touched
// it — what a cherry-pick needs. Bounded: the answer is a hint, not an inventory.
function onOtherBranches(root, name) {
  const run = args => {
    const result = spawnSync('git', args, {cwd: root, encoding: 'utf8'});
    return result.status === 0 ? result.stdout.trim() : '';
  };
  const branches = run(['branch', '--format=%(refname:short)'])
    .split('\n')
    .filter(Boolean)
    .filter(branch => run(['ls-tree', '--name-only', branch, '--', name]) === name);
  if (!branches.length) return null;
  const commit = run(['log', '--format=%h', '-1', branches[0], '--', name]);
  return {
    branches: branches.length > 3 ? [...branches.slice(0, 3), `+${branches.length - 3} more`] : branches,
    commit,
  };
}

module.exports = {
  install,
  frontmatter,
  skillStatus,
  projectSkills,
  detectShared,
  proposeConfig,
  guidance,
};
