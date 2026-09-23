// Adapters between agent runtimes' hook protocols and `flowkit gate`.
const fs = require('fs');
const {gate} = require('./verify');

// `git commit` as a subcommand, allowing global options before it (-C dir, -c k=v,
// --no-pager). `git commit-tree` and a "commit" that is another command's argument
// are not commits.
const GIT_COMMIT = /(?:^|[;&|(\s])git(?:\s+-\S+(?:\s+\S+)?)*?\s+commit(?![-\w])/;

// Options of `git commit` that select hunks while the command runs. What they commit is a
// file version that exists nowhere beforehand, so no check made now could have seen it.
// Quoted strings are dropped first so a commit message cannot look like an option.
function picksHunks(command) {
  const bare = command.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
  const commit = bare.slice(bare.search(GIT_COMMIT)).split(/[;&|]/)[0];
  return commit
    .split(/\s+/)
    .some(token => /^--(patch|interactive)$/.test(token) || /^-[a-zA-Z]*p/.test(token));
}

// PreToolUse on Bash, Claude Code and Codex alike: JSON on stdin; exit 2 blocks the call and hands
// stderr to the model as the reason. Anything unexpected exits 0 — a broken gate must
// not make the project unusable.
function preBash() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    return;
  }
  const command = input?.tool_input?.command;
  if (input?.tool_name !== 'Bash' || typeof command !== 'string' || !GIT_COMMIT.test(command)) return;
  let result;
  try {
    result = gate(input.cwd || process.cwd());
  } catch {
    return;
  }
  if (result.ok && result.active && picksHunks(command))
    result = {
      ok: false,
      reason:
        'Hunk-by-hunk commits (--patch, --interactive) build content that was never verified. ' +
        'Stage what you want first with `git add`, then run a plain `git commit`.',
    };
  if (result.ok) return;
  console.error('flowkit: commit blocked. ' + result.reason);
  process.exitCode = 2;
}

function run(name) {
  // One adapter for both runtimes; the old Claude-specific name keeps working.
  if (name === 'pre-bash' || name === 'claude-pre-bash') return preBash();
  throw Error('Unknown hook: ' + name);
}

module.exports = {run, GIT_COMMIT};
