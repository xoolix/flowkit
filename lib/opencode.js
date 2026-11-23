// flowkit for OpenCode is set up once per machine, in OpenCode's own config directory, and
// nothing is written into any repository: the plugin runs from the kit's checkout and adds
// what each repository needs while OpenCode works in it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const {spawnSync} = require('child_process');
const {pathToFileURL} = require('url');
const {frontmatter} = require('./install');

const KIT = path.resolve(__dirname, '..');
// Every file this writes carries the mark, so a later install can tell its own files, which
// it keeps current, from a developer's file of the same name, which it never touches.
const MARK = 'flowkit:opencode';

function configDir(env = process.env) {
  if (env.OPENCODE_CONFIG_DIR) return path.resolve(env.OPENCODE_CONFIG_DIR);
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode');
}

// A plugin file in the config directory is loaded directly; re-exporting the kit's module,
// rather than copying it, makes a `git pull` of the kit the only update the plugin needs.
const loader = () =>
  `// ${MARK} — written by \`flowkit opencode install\`; the plugin lives in the kit's checkout.\n` +
  `export {default} from ${JSON.stringify(pathToFileURL(path.join(KIT, 'opencode/plugin.mjs')).href)};\n`;

// OpenCode agents grant tools through permissions rather than a tool list. Both agents read
// and never edit or hand work to another agent; the explorer does not run commands either,
// while the reviewer inspects with git. No model: its name depends on the providers each
// developer has configured, so the agent runs on the session's.
const DENY = {
  'flow-explorer': ['edit', 'shell', 'subagent'],
  'flow-reviewer': ['edit', 'subagent'],
};
function agent(name) {
  const text = fs.readFileSync(path.join(KIT, 'agents', name + '.md'), 'utf8');
  const end = text.indexOf('\n---', 4);
  const description = text
    .slice(4, end)
    .split('\n')
    .find(line => line.startsWith('description:'));
  return [
    '---',
    `# ${MARK} — written by \`flowkit opencode install\` from the kit's agents/${name}.md`,
    description,
    'mode: subagent',
    'permissions:',
    ...DENY[name].map(action => `  - {action: ${action}, resource: "*", effect: deny}`),
    text.slice(end + 1),
  ].join('\n');
}

function install(env = process.env) {
  const dir = configDir(env);
  const report = {dir, changed: [], warnings: []};
  const files = {
    'plugins/flowkit.js': loader(),
    'agents/flow-explorer.md': agent('flow-explorer'),
    'agents/flow-reviewer.md': agent('flow-reviewer'),
  };
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(dir, name);
    // lstat, not exists: a symlink — even one that points nowhere — is the developer's, and
    // writing to it would write wherever it points.
    const stat = fs.lstatSync(file, {throwIfNoEntry: false});
    const current = stat?.isFile() ? fs.readFileSync(file, 'utf8') : null;
    if (current === content) continue;
    if (stat && (!stat.isFile() || !current.includes(MARK))) {
      report.warnings.push(`${name} is not flowkit's and was left as it is; move it to install ours`);
      continue;
    }
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, content);
    report.changed.push(name);
  }
  return report;
}

// The skills a repository gets in OpenCode. The flow is opt-in per repository — `git config
// flowkit.enabled true`, which no file in the tree carries and every worktree shares — because
// the plugin is loaded everywhere and a colleague's repository is no place for it. A checkout
// that holds an install — its own, or a worktree's links to the main one — already shows its
// copies to OpenCode, so adding the kit's would list each skill twice. Only this checkout
// counts: a worktree the kit was never linked into has no copies, whatever the main has.
function skills(directory) {
  const git = (...args) =>
    spawnSync('git', ['-C', directory, ...args], {encoding: 'utf8'}).stdout?.trim() ?? '';
  if (git('config', '--bool', '--get', 'flowkit.enabled') !== 'true') return [];
  const checkout = git('rev-parse', '--show-toplevel');
  if (checkout && fs.existsSync(path.join(checkout, '.flowkit'))) return [];
  const manifest = JSON.parse(fs.readFileSync(path.join(KIT, 'skills.json'), 'utf8')).skills;
  return manifest.map(({name}) => {
    const file = path.join(KIT, 'skills', name, 'SKILL.md');
    const text = fs.readFileSync(file, 'utf8');
    const head = text.slice(4, text.indexOf('\n---', 4));
    return {
      id: name,
      name,
      description: frontmatter(file).description,
      path: file,
      content: text.slice(text.indexOf('\n---', 4) + 5).replace(/^\n+/, ''),
      // A skill only the user invokes stays out of the model's list, as it does in Claude Code.
      ...(/^disable-model-invocation:\s*true\s*$/m.test(head) ? {autoinvoke: false} : {}),
    };
  });
}

module.exports = {install, configDir, skills};
