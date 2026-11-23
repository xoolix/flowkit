// flowkit for OpenCode, loaded once per machine from the kit's own checkout rather than
// copied into each repository. OpenCode v2 hands a plugin a context of named hooks; this
// one uses three of them.
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const KIT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const BIN = path.join(KIT, 'bin');
const CLI = path.join(BIN, 'flowkit');
const {skills} = createRequire(import.meta.url)('../lib/opencode.js');

export default {
  id: 'flowkit',
  setup(ctx) {
    const directory = ctx.location.directory;

    // The commit gate. The decision stays in `flowkit hook pre-bash`, the adapter Claude Code
    // and Codex already run, fed the same JSON — so the three runtimes cannot disagree about
    // a commit. It runs in a child process so that a broken kit fails open, as the other
    // hooks do: only exit 2 blocks. Throwing is how a before-hook stops an OpenCode tool, and
    // the message is what the model reads. It is on in every repository: without an active
    // run the gate lets every commit through, so it needs no opt-in.
    ctx.tool.hook('execute.before', event => {
      const command = event?.input?.command;
      if (event?.tool !== 'shell' || typeof command !== 'string' || !/\bcommit\b/.test(command)) return;
      const result = spawnSync('node', [CLI, 'hook', 'pre-bash'], {
        cwd: directory,
        encoding: 'utf8',
        input: JSON.stringify({tool_name: 'Bash', tool_input: {command}, cwd: directory}),
      });
      if (result.status === 2) throw new Error(result.stderr.trim());
    });

    // The kit's skills, read from its checkout each time OpenCode rebuilds its list, so
    // enabling a repository needs only a reload.
    ctx.skill.transform(editor => {
      for (const skill of skills(directory)) editor.add(skill);
    });

    // The skills run the engine as `flowkit`, and nothing installed it on the PATH: the kit
    // lives wherever its checkout is. Every shell command OpenCode starts gets it first.
    ctx.shell.hook('create.before', event => {
      event.env ||= {};
      event.env.PATH = [BIN, event.env.PATH ?? process.env.PATH].filter(Boolean).join(path.delimiter);
    });
  },
};
