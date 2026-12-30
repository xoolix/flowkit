# flowkit — guide for agents

Conventions for this repository, read by Codex and by Claude Code. `README.md` is the reference
for what the kit does and how a project installs it; this file is how to work **on** the kit.

## What this is

A CLI plus a set of skills that make agent work checkable: `flowkit init` installs the skills into
a project's runtimes, and `flowkit verify` replays the tests on a recorded baseline to decide
whether a change is actually verified. The kit is installed into other people's repositories, so a
bug here is a bug in every checkout that installed it, and `init` has to be safe to re-run over
whatever an older install left behind.

## Stack

- Node ≥ 18, CommonJS (`require`), and **no dependencies** — none at run time, none for the tests.
  Nothing is installed to work here; keep it that way. Prettier runs through `npx` at the version
  pinned in the scripts.
- `bin/flowkit` is argv and terminal output only. The logic lives in `lib/`, one file per command
  group: `verify.js`, `install.js`, `review.js`, `commit-message.js`, `hook.js`.
- Two outputs per command: the summary on **stderr** for the person, the JSON on **stdout** for the
  agent or script (`--json`, or whenever stdout is not a TTY).
- Skills are `skills/<name>/SKILL.md` with frontmatter (`name`, and a `description` that says what
  the skill does and ends with when to reach for it — `Use when …`), declared in `skills.json` with
  a `role` (`entry` | `core` | `on-demand`, exactly one `entry`) and a `when`. A skill directory
  missing from the manifest is not shipped, and `tests/skills-manifest.test.js` fails until it is
  declared.
- Vendored third-party skills keep their attribution in the SKILL.md header and their licence text
  in `third-party/`; say which licence is honoured when the upstream file disagrees with its repo.

## Tests

- `npm test` → `node --test tests/*.test.js`. Hermetic: each test builds its own project in a temp
  directory and runs the CLI there. No network, no shared fixture state.
- `tests/<topic>.test.js`, named after the behaviour it pins, not after the module.
- A test drives the CLI or a `lib/` entry point. Internals are not tested directly.
- TDD, and the kit's own gate applies to itself: start a run, write the failing test first, and let
  `node .flowkit/bin/flowkit verify` say whether it holds.
- **Changing `lib/` or `bin/` does not change the installed copy.** `.flowkit/` here is a local
  install like any other, so re-run `node bin/flowkit init .` after an engine change for the hooks,
  the gate and the skills to be the code you just wrote.

## Format

- `npm run format` before committing. `npm run format:check` is in the regressions, so `verify`
  fails on any drift; the style itself is `.prettierrc.json`.
- Comments follow the `no-comments` skill: only its keep-list survives — licence headers, behaviour
  forced by something we cannot change, public API docs, issue links, and flow or architecture
  comments that are still true. A surprise in our own code is
  a rename, an extraction or a type, not prose. Older files still carry why-comments; they go as
  each file is touched, never in a repo-wide pass.

## Git

- Commit only when asked. Never push unless asked.
- Commit subjects in English, Conventional Commits with the area in parentheses, stating the change
  as a fact rather than an order: `fix(init): the kit runs in a project whose package.json says
  type: module`. The body says why.
- A version bump is its own commit: `chore: 0.2.0`.
- No AI attribution trailers or footers.

<!-- flowkit:start -->
## Building and fixing code

For any feature, fix or refactor, follow the `flow` skill (`.claude/skills/flow`,
`.agents/skills/flow`): size the work, start a run, implement test-first, and let
`node .flowkit/bin/flowkit verify` decide whether it is verified. Never claim work is
verified without its exit 0, and do not commit while the active run is unverified.
<!-- flowkit:end -->
