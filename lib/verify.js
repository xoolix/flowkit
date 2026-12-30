// flowkit's deterministic core. The session that has the context does the work;
// this only answers questions a model should not be trusted to answer about itself:
// did the tests fail before the change, do they pass after it, what was touched,
// does the rest of the project still hold, and is that still what is on disk.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');

const TAIL = 4000;
const DEFAULT_TIMEOUT_MS = 600000;
// Dependency directories that are safe to share with a baseline replay. Build output
// (target/, build/, dist/) is deliberately absent: it carries the candidate's code.
const SHARED_DEPS = ['node_modules', '.venv', 'venv', 'vendor'];
const LOAD_FAILURE =
  /Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|SyntaxError|ImportError|ModuleNotFoundError|cannot find symbol|could not compile|error\[E\d+\]|collected 0 items|no tests? (?:found|ran|to run)/i;

function git(root, args, {env, input, allowFailure = false, raw = false} = {}) {
  const result = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    input,
    env: {...process.env, ...env},
    maxBuffer: 1 << 28,
  });
  if (result.status !== 0 && !allowFailure)
    throw Error(`git ${args.join(' ')} failed: ${(result.stderr || '').trim()}`);
  return raw ? result.stdout : result.stdout.trim();
}

// Path lists come from Git NUL-delimited and untrimmed: a file name may be, begin or end
// with whitespace, and trimming the stream would silently drop or rename it.
function gitPaths(root, args) {
  return git(root, args, {raw: true}).split('\0').filter(Boolean);
}

// Single quotes are the only shell quoting with no expansion inside.
const shellQuote = value => "'" + value.replace(/'/g, "'\\''") + "'";

function projectRoot(cwd) {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {cwd, encoding: 'utf8'});
  if (result.status !== 0) throw Error('flowkit needs a Git project');
  return fs.realpathSync(result.stdout.trim());
}

function storeRoot(root) {
  return path.resolve(root, git(root, ['rev-parse', '--git-path', 'flowkit']));
}

// The working tree as a Git tree object: tracked and untracked files, .gitignore
// honoured, without touching the real index or HEAD. Identity of a candidate is this
// hash, so "is the verified work still what is on disk" is one string comparison.
function worktreeTree(root) {
  const store = storeRoot(root);
  fs.mkdirSync(store, {recursive: true});
  const index = path.join(store, `index-${process.pid}`);
  try {
    // Never seeded from the real index: that would inherit Git's stat cache, and a same-size
    // rewrite within the same second would be read as unchanged. Seeded from HEAD instead
    // (no stat data, so every tracked file is re-read): `add -A` alone skips tracked files
    // that .gitignore covers, and Git commits those, so the tree would not be the commit's.
    fs.rmSync(index, {force: true});
    const env = {GIT_INDEX_FILE: index};
    const head = git(root, ['rev-parse', '-q', '--verify', 'HEAD^{tree}'], {allowFailure: true});
    if (head) git(root, ['read-tree', head], {env});
    git(root, ['add', '-A'], {env});
    return git(root, ['write-tree'], {env});
  } finally {
    fs.rmSync(index, {force: true});
    fs.rmSync(index + '.lock', {force: true});
  }
}

function materialize(root, tree, destination) {
  const index = path.join(storeRoot(root), `replay-index-${process.pid}`);
  try {
    const env = {GIT_INDEX_FILE: index};
    git(root, ['read-tree', tree], {env});
    git(root, ['checkout-index', '-a', '--prefix=' + destination + path.sep], {env});
  } finally {
    fs.rmSync(index, {force: true});
  }
}

function changedFiles(root, from, to) {
  return gitPaths(root, ['diff-tree', '-r', '--name-only', '--no-renames', '-z', from, to]);
}

const COMMENT_SYNTAXES = [
  {
    opens: ['//', '/*'],
    extensions:
      'js mjs cjs jsx ts tsx mts cts java kt kts scala groovy go rs c h cc cpp hpp cs swift dart php scss less tf',
  },
  {opens: ['/*'], extensions: 'css sql'},
  {
    opens: ['#'],
    extensions: 'py rb sh bash zsh fish yml yaml toml r pl ex exs tf ps1 nix mk dockerfile makefile php',
  },
  {opens: ['--'], extensions: 'sql lua hs elm'},
  {opens: ['<!--'], extensions: 'html htm xml vue svelte svg'},
];
const commentOpens = new Map();
for (const {opens, extensions} of COMMENT_SYNTAXES)
  for (const extension of extensions.split(' '))
    commentOpens.set(extension, [...(commentOpens.get(extension) || []), ...opens]);

function commentSyntax(file) {
  const name = path.basename(file).toLowerCase();
  return commentOpens.get(name.slice(name.lastIndexOf('.') + 1));
}

function hasComment(line, opens) {
  if (opens.includes('/*') && /^\*(\s|\/|$)/.test(line)) return true;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    if (quote) {
      if (line[i] === '\\') i++;
      else if (line[i] === quote) quote = null;
    } else if ('"\'`'.includes(line[i])) quote = line[i];
    else if ((i === 0 || /\s/.test(line[i - 1])) && opens.some(open => line.startsWith(open, i))) return true;
  }
  return false;
}

function commentScan(root, changed, from, to) {
  const comments = [];
  const unscanned = [];
  let deleted;
  try {
    deleted = new Set(
      gitPaths(root, ['diff-tree', '-r', '--name-only', '--no-renames', '--diff-filter=D', '-z', from, to]),
    );
  } catch {
    return {comments, commentsUnscanned: changed.filter(commentSyntax)};
  }
  for (const file of changed) {
    const opens = commentSyntax(file);
    if (!opens || deleted.has(file)) continue;
    let diff;
    try {
      diff = git(
        root,
        [
          '--literal-pathspecs',
          '-c',
          'diff.interHunkContext=0',
          'diff',
          '--text',
          '-U0',
          '--no-color',
          '--no-ext-diff',
          '--no-textconv',
          from,
          to,
          '--',
          file,
        ],
        {raw: true},
      );
    } catch {
      unscanned.push(file);
      continue;
    }
    let line = null;
    for (const text of diff.split('\n')) {
      if (text.startsWith('diff ')) line = null;
      else if (text.startsWith('@@ ')) line = Number(/\+(\d+)/.exec(text)[1]);
      else if (line === null || text.startsWith('-') || text.startsWith('\\')) continue;
      else {
        const shebang = line === 1 && text.startsWith('+#!');
        if (text.startsWith('+') && !shebang && hasComment(text.slice(1).trim(), opens))
          comments.push({file, line, text: text.slice(1).trim()});
        line++;
      }
    }
  }
  return {comments, commentsUnscanned: unscanned};
}

function inScope(file, scope) {
  return scope.some(pattern => {
    if (pattern.endsWith('/')) return file.startsWith(pattern);
    if (!/[*?]/.test(pattern)) return file === pattern || file.startsWith(pattern + '/');
    const source = pattern
      .split(/(\*\*\/|\*\*|\*|\?)/)
      .map(part =>
        part === '**/'
          ? '(?:.*/)?'
          : part === '**'
            ? '.*'
            : part === '*'
              ? '[^/]*'
              : part === '?'
                ? '[^/]'
                : part.replace(/[.+^${}()|[\]\\]/g, '\\$&'),
      )
      .join('');
    return new RegExp('^' + source + '$').test(file);
  });
}

function runCommand(argv, {cwd, timeoutMs, logFile}) {
  const started = Date.now();
  const result = spawnSync(argv[0], argv.slice(1), {
    cwd,
    encoding: 'utf8',
    timeout: timeoutMs,
    killSignal: 'SIGKILL',
    maxBuffer: 1 << 28,
  });
  const output = (result.stdout || '') + (result.stderr || '');
  if (logFile) fs.writeFileSync(logFile, output);
  return {
    argv,
    exitCode: result.status,
    timedOut: result.error?.code === 'ETIMEDOUT',
    error: result.error && result.error.code !== 'ETIMEDOUT' ? result.error.message : undefined,
    durationMs: Date.now() - started,
    tail: output.slice(-TAIL),
    output,
  };
}

function validateConfig(config) {
  const isArgv = value =>
    Array.isArray(value) && value.length && value.every(part => typeof part === 'string');
  const isPaths = value =>
    Array.isArray(value) && value.every(part => typeof part === 'string' && part.trim());
  if (!isArgv(config.testCmd)) throw Error('testCmd must be the project test command as an argv array');
  if (
    config.contractText !== undefined &&
    (typeof config.contractText !== 'string' || !config.contractText.trim())
  )
    throw Error('contractText must be the contract as text');
  if (
    config.projectSkills !== undefined &&
    (!Array.isArray(config.projectSkills) ||
      !config.projectSkills.every(
        entry =>
          entry &&
          typeof entry.use === 'string' &&
          entry.use.trim() &&
          isPaths(entry.when) &&
          entry.when.length,
      ))
  )
    throw Error('projectSkills must be a list of {use: "<skill>", when: ["<path or glob>", ...]}');
  if (config.review !== undefined && !['auto', 'required'].includes(config.review))
    throw Error('review must be "auto" or "required"');
  if (
    config.reviewRounds !== undefined &&
    !(Number.isInteger(config.reviewRounds) && config.reviewRounds >= 1)
  )
    throw Error('reviewRounds must be a positive integer');
  for (const key of ['reviewer', 'reviewerFallback'])
    if (config[key] !== undefined && !['codex', 'claude'].includes(config[key]))
      throw Error(key + ' must be "codex" or "claude"');
  // Keyed by runtime: one flowkit.json serves sessions driven from either side, and a model
  // name for one CLI means nothing to the other.
  for (const key of ['reviewModel', 'reviewEffort']) {
    const value = config[key];
    if (
      value !== undefined &&
      !(
        value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        Object.entries(value).every(
          ([runtime, name]) =>
            ['codex', 'claude'].includes(runtime) && typeof name === 'string' && name.trim(),
        )
      )
    )
      throw Error(key + ' must be an object keyed by runtime: {"claude": "...", "codex": "..."}');
  }
  for (const key of ['tests', 'scope', 'deps', 'criticalPaths'])
    if (config[key] !== undefined && !isPaths(config[key])) throw Error(key + ' must be an array of paths');
  if (config.regress !== undefined && (!Array.isArray(config.regress) || !config.regress.every(isArgv)))
    throw Error('regress must be an array of argv arrays');
  for (const name of [...(config.tests || []), ...(config.deps || [])])
    if (path.isAbsolute(name) || name.split(/[\\/]/).includes('..'))
      throw Error('Paths must stay inside the project: ' + name);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' && fallback !== undefined) return fallback;
    throw error;
  }
}

function activeRun(root, id) {
  const store = storeRoot(root);
  id ||= readJson(path.join(store, 'active.json'), {}).id;
  if (!id) return null;
  const dir = path.join(store, id);
  if (!fs.existsSync(path.join(dir, 'run.json'))) throw Error('Unknown run: ' + id);
  return {id, dir, run: readJson(path.join(dir, 'run.json'))};
}

function start(cwd, id, overrides) {
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(id || '')) throw Error('Run id must be kebab-case');
  const root = projectRoot(cwd);
  // Project defaults (regressions, dependency dirs, timeouts) live in flowkit.json so a
  // run only has to say what is specific to it.
  const defaults = readJson(path.join(root, 'flowkit.json'), {});
  const config = {...defaults, ...overrides};
  // Review policy belongs to the project: a run may add to it, never take from it.
  if (defaults.review === 'required') config.review = 'required';
  if (defaults.criticalPaths || overrides.criticalPaths)
    config.criticalPaths = [
      ...new Set([...(defaults.criticalPaths || []), ...(overrides.criticalPaths || [])]),
    ];
  validateConfig(config);
  // Starting over an active run would move the pointer the gate reads, so work in flight
  // would silently stop being protected: its verdict is no longer what `gate` consults,
  // and a commit of it would pass unchecked. The run in progress decides, not this one.
  const inFlight = activeRun(root);
  if (inFlight && inFlight.id !== id)
    throw Error(
      `Run ${inFlight.id} is still active, and starting another would leave its work ungated. ` +
        `Finish it (\`flowkit verify\`) or end it (\`flowkit close\`) first; \`flowkit status\` shows where it stands.`,
    );
  const dir = path.join(storeRoot(root), id);
  if (fs.existsSync(dir)) throw Error(`Run ${id} already exists; verify it, close it, or pick another id`);
  fs.mkdirSync(dir, {recursive: true});
  const baseline = worktreeTree(root);
  // A ref keeps the baseline objects alive through git gc for as long as the run exists.
  const commit = git(root, ['commit-tree', baseline, '-m', 'flowkit baseline ' + id], {
    env: {
      GIT_AUTHOR_NAME: 'flowkit',
      GIT_AUTHOR_EMAIL: 'flowkit@localhost',
      GIT_COMMITTER_NAME: 'flowkit',
      GIT_COMMITTER_EMAIL: 'flowkit@localhost',
    },
  });
  git(root, ['update-ref', `refs/flowkit/${id}`, commit]);
  const run = {id, baseline, config, startedAt: new Date().toISOString()};
  fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run, null, 2) + '\n');
  fs.writeFileSync(path.join(storeRoot(root), 'active.json'), JSON.stringify({id}) + '\n');
  // Routed project skills are announced at start, when they can still shape the work.
  const routed = config.projectSkills || [];
  const present = new Set(
    require('./install')
      .projectSkills(root)
      .map(skill => skill.name),
  );
  return {
    id,
    baseline,
    config,
    projectSkills: routed,
    missingProjectSkills: routed.map(entry => entry.use).filter(name => !present.has(name)),
  };
}

// Ignored dependency directories, wherever they sit: a workspace keeps one per package.
// Names without a slash match by basename at any depth; with a slash, that exact path.
function dependencyDirs(root, wanted) {
  const ignored = gitPaths(root, [
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '-z',
  ])
    .filter(entry => entry.endsWith('/'))
    .map(entry => entry.slice(0, -1));
  return ignored.filter(dir => wanted.includes(dir) || wanted.includes(path.basename(dir)));
}

// A tree materialized outside the project, with the run's test files laid over it and the
// project's dependencies linked in. Baseline and control are built by this one function, so
// the production code is the only thing that differs between them.
function replayCommand(root, tree, config, {timeoutMs, logFile}) {
  const replay = fs.mkdtempSync(path.join(os.tmpdir(), 'flowkit-replay-'));
  try {
    materialize(root, tree, replay);
    for (const file of config.tests) {
      const target = path.join(replay, file);
      fs.rmSync(target, {recursive: true, force: true});
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.cpSync(path.join(root, file), target, {recursive: true});
    }
    for (const name of dependencyDirs(root, config.deps || SHARED_DEPS)) {
      const target = path.join(replay, name);
      if (fs.existsSync(target)) continue;
      fs.mkdirSync(path.dirname(target), {recursive: true});
      fs.symlinkSync(fs.realpathSync(path.join(root, name)), target);
    }
    return runCommand(config.testCmd, {cwd: replay, timeoutMs, logFile});
  } finally {
    fs.rmSync(replay, {recursive: true, force: true});
  }
}

function replayRed(root, {dir, run}, config, timeoutMs, {candidate, greenOk}) {
  const result = replayCommand(root, run.baseline, config, {timeoutMs, logFile: path.join(dir, 'red.log')});
  const step = {name: 'red', ...result, ok: true};
  if (result.timedOut || result.error) {
    step.ok = false;
    step.reason = 'The test command could not run against the baseline: ' + (result.error || 'timeout');
    return step;
  }
  if (result.exitCode === 0) {
    step.ok = false;
    step.reason =
      'The tests passed on the baseline, so they do not prove this change. ' +
      'Make them assert the new behaviour, or start the run with tests: [] if none apply.';
    return step;
  }
  // A failure only means RED if the same replay can pass at all. The control is the
  // candidate, materialized the same way: if it fails too while the workspace is green,
  // the replay is missing something and the baseline failure proves nothing.
  if (greenOk) {
    const control = replayCommand(root, candidate, config, {
      timeoutMs,
      logFile: path.join(dir, 'red-control.log'),
    });
    step.durationMs += control.durationMs;
    if (control.exitCode !== 0 || control.timedOut || control.error) {
      step.ok = false;
      step.tail = control.tail;
      step.reason =
        'The replay environment cannot run these tests even on the candidate, so failing on the ' +
        'baseline proves nothing. Usually an ignored directory or file the tests need is missing ' +
        'from the replay: list it in `deps` (output below).';
      return step;
    }
  }
  const suspect = result.output.split('\n').find(line => LOAD_FAILURE.test(line));
  if (suspect) step.suspect = suspect.trim().slice(0, 300);
  return step;
}

function verify(cwd, id) {
  const root = projectRoot(cwd);
  const active = activeRun(root, id);
  if (!active) throw Error('No active run; use flowkit start <id> --config <file>');
  const {dir, run} = active;
  const config = {tests: [], regress: [], ...run.config};
  const timeoutMs = config.timeoutMs || DEFAULT_TIMEOUT_MS;
  const started = Date.now();
  const candidate = worktreeTree(root);
  const changed = changedFiles(root, run.baseline, candidate);
  const steps = [];
  const unchangedBy = (step, what) => {
    if (worktreeTree(root) === candidate) return;
    step.ok = false;
    step.reason = `${what} changed the project; verification commands must only observe it`;
  };

  if (config.scope) {
    const outside = changed.filter(file => !inScope(file, [...config.scope, ...config.tests]));
    steps.push({
      name: 'scope',
      ok: !outside.length,
      ...(outside.length ? {reason: 'Changed outside the declared scope: ' + outside.join(', ')} : {}),
    });
  }
  const green = {
    name: 'green',
    ...runCommand(config.testCmd, {cwd: root, timeoutMs, logFile: path.join(dir, 'green.log')}),
  };
  green.ok = green.exitCode === 0 && !green.timedOut && !green.error;
  if (!green.ok)
    green.reason = green.timedOut ? 'The test command timed out' : 'The tests fail on the candidate';
  unchangedBy(green, 'The test command');
  // A mistyped path would make the replay fail for the wrong reason and read as RED.
  const missing = config.tests.filter(file => !fs.existsSync(path.join(root, file)));
  if (missing.length)
    steps.push({
      name: 'tests-exist',
      ok: false,
      reason: 'Declared test files do not exist: ' + missing.join(', '),
    });
  else if (config.tests.length)
    steps.push(replayRed(root, active, config, timeoutMs, {candidate, greenOk: green.ok}));

  steps.push(green);

  // Regressions are the slow part; they only mean something once the change itself holds.
  if (steps.every(step => step.ok))
    for (const [index, argv] of config.regress.entries()) {
      const step = {
        name: 'regress-' + (index + 1),
        ...runCommand(argv, {cwd: root, timeoutMs, logFile: path.join(dir, `regress-${index + 1}.log`)}),
      };
      step.ok = step.exitCode === 0 && !step.timedOut && !step.error;
      if (!step.ok)
        step.reason = step.timedOut ? 'Regression command timed out' : 'Regression command failed';
      unchangedBy(step, 'A regression command');
      steps.push(step);
      if (!step.ok) break;
    }

  for (const step of steps) delete step.output;
  const verdict = {
    id: run.id,
    ok: steps.every(step => step.ok),
    tdd: config.tests.length > 0,
    // Informational: which house skills cover the files that actually changed.
    projectSkills: (config.projectSkills || [])
      .filter(entry => changed.some(file => inScope(file, entry.when)))
      .map(entry => entry.use),
    baseline: run.baseline,
    candidate,
    changed,
    ...commentScan(root, changed, run.baseline, candidate),
    steps,
    totalMs: Date.now() - started,
    at: new Date().toISOString(),
  };
  verdict.verdictFile = path.join(dir, 'verdict.json');
  fs.writeFileSync(verdict.verdictFile, JSON.stringify(verdict, null, 2) + '\n');
  fs.appendFileSync(
    path.join(dir, 'history.jsonl'),
    JSON.stringify({
      at: verdict.at,
      ok: verdict.ok,
      candidate,
      totalMs: verdict.totalMs,
      steps: steps.map(({name, ok, durationMs, exitCode}) => ({name, ok, durationMs, exitCode})),
    }) + '\n',
  );
  return verdict;
}

// Paths whose staged state (content, mode or deletion) is about to be committed and is
// not what the candidate tree holds for them.
function staleStagedPaths(root, candidate) {
  // Plumbing with explicit flags: the porcelain `git diff` obeys user configuration such as
  // diff.ignoreSubmodules, and a gate must not see less because of how a machine is set up.
  const against = tree =>
    gitPaths(root, [
      'diff-index',
      '--cached',
      '--name-only',
      '--no-renames',
      '--ignore-submodules=none',
      '-z',
      tree,
    ]);
  const head = git(root, ['rev-parse', '-q', '--verify', 'HEAD^{commit}'], {allowFailure: true});
  const staged = against(head || git(root, ['hash-object', '-t', 'tree', '/dev/null']));
  if (!staged.length) return [];
  const differs = new Set(against(candidate));
  return staged.filter(file => differs.has(file));
}

// For hooks: is there work in flight that has not been verified as it stands now?
function gate(cwd) {
  const root = projectRoot(cwd);
  const active = activeRun(root);
  if (!active) return {ok: true, reason: 'No active run'};
  const verdict = readJson(path.join(active.dir, 'verdict.json'), null);
  const hint = `Run \`flowkit verify\` (or \`flowkit close\` to abandon run ${active.id}).`;
  if (!verdict) return {ok: false, reason: `Run ${active.id} has not been verified. ${hint}`};
  if (!verdict.ok) return {ok: false, reason: `Run ${active.id} failed its last verification. ${hint}`};
  if (verdict.candidate !== worktreeTree(root))
    return {ok: false, reason: `The project changed since run ${active.id} was verified. ${hint}`};
  // `git commit` ships the index, not the working tree that was just compared. Anything
  // staged must be byte-identical to the verified candidate; leaving work unstaged is fine.
  const stale = staleStagedPaths(root, verdict.candidate);
  if (stale.length)
    return {
      ok: false,
      reason:
        `Staged content differs from what run ${active.id} verified: ${stale.join(', ')}. ` +
        'Stage the verified version first, as its own command: `git add -- ' +
        stale.map(shellQuote).join(' ') +
        '`.',
    };
  const config = active.run.config;
  const critical = verdict.changed.filter(file => inScope(file, config.criticalPaths || []));
  if (config.review === 'required' || critical.length) {
    const review = readJson(path.join(active.dir, 'review.json'), null);
    const why = critical.length ? ` (critical paths: ${critical.join(', ')})` : '';
    const how = ' Run `flowkit review --by codex|claude` with the runtime you are not.';
    if (!review)
      return {ok: false, reason: `Run ${active.id} needs a cross-review before it ships${why}.${how}`};
    // A fix made after the review is code nobody else has read.
    if (review.candidate !== verdict.candidate)
      return {ok: false, reason: `Run ${active.id} changed since its cross-review${why}.${how}`};
  }
  return {ok: true, active: true, reason: `Run ${active.id} is verified as it stands`};
}

function status(cwd, id) {
  const root = projectRoot(cwd);
  const active = activeRun(root, id);
  if (!active) return {id: null};
  const history = fs.existsSync(path.join(active.dir, 'history.jsonl'))
    ? fs
        .readFileSync(path.join(active.dir, 'history.jsonl'), 'utf8')
        .split('\n')
        .filter(Boolean)
        .map(line => JSON.parse(line))
    : [];
  const verdict = readJson(path.join(active.dir, 'verdict.json'), null);
  const review = readJson(path.join(active.dir, 'review.json'), null);
  return {
    id: active.id,
    startedAt: active.run.startedAt,
    attempts: history.length,
    totalMs: history.reduce((total, entry) => total + entry.totalMs, 0),
    verified: Boolean(verdict?.ok) && verdict.candidate === worktreeTree(root),
    lastVerdict: verdict && {ok: verdict.ok, tdd: verdict.tdd, at: verdict.at, changed: verdict.changed},
    review: review && {
      by: review.by,
      mode: review.mode || 'standard',
      fallback: Boolean(review.fallbackFrom),
      findings: review.findings.length,
      at: review.at,
      // A fix after the review moves the candidate; the findings still stand as history.
      current: review.candidate === verdict?.candidate,
    },
    config: active.run.config,
  };
}

// Closing keeps the evidence and drops only the pointer and the baseline ref.
function close(cwd, id) {
  const root = projectRoot(cwd);
  const active = activeRun(root, id);
  if (!active) return {closed: null};
  git(root, ['update-ref', '-d', `refs/flowkit/${active.id}`], {allowFailure: true});
  const pointer = path.join(storeRoot(root), 'active.json');
  if (readJson(pointer, {}).id === active.id) fs.rmSync(pointer, {force: true});
  fs.renameSync(active.dir, active.dir + '.closed-' + Date.now());
  return {closed: active.id};
}

module.exports = {
  start,
  verify,
  gate,
  status,
  close,
  inScope,
  worktreeTree,
  // Shared with review.js, which observes the same run store and candidate identity.
  internals: {git, projectRoot, activeRun, readJson, DEFAULT_TIMEOUT_MS},
};
