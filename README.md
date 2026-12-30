# flowkit

Skills plus one deterministic gate for building software with coding agents
(Claude Code, Codex). No dependencies beyond Node ≥ 18 and Git.

The idea: **the session that has the context does the work; a small tool decides whether
the work is verified.** There is no orchestrator, no phase pipeline and no worker
processes. The agent sizes the request, writes only the contract that size needs,
implements test-first, and then `flowkit verify` checks — by executing things, not by
asking a model — that:

1. the new tests **fail on the baseline** (the working tree as it was when the run started),
2. the same tests **pass on the candidate** — in the workspace, and in a control replay built
   exactly like the baseline one, so a broken replay environment can never pass for RED,
3. every changed file is **inside the declared scope**,
4. the project's **regression commands** pass,
5. no verification command **rewrote the project**,

Then `flowkit review` has **the other model** review the verified diff against the
contract, read-only; findings are recorded against that exact candidate and treated as
claims to reproduce with a failing test. It reads from the session which runtime is
running it and reviews with the other one, so the same repository gets a real cross-family
review whichever runtime the work was done from; `--by` overrides it, and a review by the
family that wrote the code is always adversarial and recorded as same-family. When the
other model is unavailable, `--fallback` runs a fresh instance of the same model in
adversarial stance — it must list
and attack every claim — and the record says it is a fallback, not a cross-model review.
A reviewer that *answered* is never replaced: a malformed answer fails. The loop
converges by rule, not by taste: another round is warranted only while high or medium
findings remain, a finding that comes back unchanged is flagged as not fixed, and
`reviewRounds` caps the rounds, at 3 unless the project sets it. `reviewModel` and `reviewEffort` pin what each reviewer runs
on, and the record and the commit trailer say what was asked for — a review on a CLI default
is recorded as one. Adversarial and critical-path reviews never run below effort `high`.
Project policy (`review: "required"`,
`criticalPaths`) can make that review mandatory.

A hook blocks `git commit` inside agent sessions — Claude Code and Codex alike, they
speak the same PreToolUse protocol — while the active run is unverified or has changed
since it was verified.

## Install into a project

### Let the agent install it

Open Claude Code or Codex at the root of the project and paste:

```text
Install flowkit (https://github.com/xoolix/flowkit) in this project.

1. If ~/flowkit does not exist, run `git clone https://github.com/xoolix/flowkit ~/flowkit`;
   if it does, run `git -C ~/flowkit pull`.
2. From this project's root, run `node ~/flowkit/bin/flowkit init` and tell me what it
   decided (local or in the tree) and why.
3. Read the "regress" commands in the flowkit.json it wrote and compare them with what the
   project really runs: package.json scripts, Makefile, CI workflows. Run each one and show
   me the result. Every one must be a check (no --fix, no --write) and pass now. Propose
   corrections and apply them when I say yes.
4. If ~/.claude/CLAUDE.md or ~/.codex/AGENTS.md does not mention flowkit, add the block
   under "The global pointer" in ~/flowkit/README.md to each. Show me the change before you
   write it.
5. Commit nothing. End with what is left for me: /hooks once in Codex, and a new session so
   the skills load.
```

For the next project, the same prompt does only what is missing.

### Quick start

By hand, the same steps:


1. Clone the kit once per machine (Node ≥ 18 and Git are all it needs):

   ```sh
   git clone https://github.com/xoolix/flowkit ~/flowkit
   ```

   Or `npm link` inside the clone once, then `flowkit init` anywhere.
2. In each project, from its root: `node ~/flowkit/bin/flowkit init`. It says what it decided
   — a local install in a shared repository, in the tree in one of your own — and why.
3. Open the `flowkit.json` it wrote and check `"regress"`: the commands that must stay green on
   every change (typecheck, lint, tests). `init` guesses them from the project; you know them.
4. Codex only: open Codex in the project and run `/hooks` once, so it trusts the commit gate.
5. Paste the global pointer below into `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`, once per
   machine.
6. Optional: a memory tool such as [Engram](https://github.com/Gentleman-Programming/engram).
   The `flow` skill uses it when it is there; nothing breaks without it.

Then ask for work as usual — see [Use](#use).

### The global pointer

A local install is in nobody else's checkout, so nothing in the repository names the kit.
These lines, in `~/.claude/CLAUDE.md` for Claude Code and `~/.codex/AGENTS.md` for Codex, make
the flow the way work is done wherever `.flowkit/` exists, and say nothing anywhere else:

```markdown
## Building and fixing code

- **If `.flowkit/` exists in the repository you are working in**, every feature, fix or refactor
  goes through the `flow` skill: size the work, start a run, implement test-first, and let
  `node .flowkit/bin/flowkit verify` decide whether it is verified. Never call work verified
  without its exit 0, and do not commit while the active run is unverified.
- If `.flowkit/` is not there, this section does not apply.
```

Without it the skills still trigger from their descriptions, but the flow is a suggestion
rather than the rule.

### What `init` installs

| Installed | Purpose |
|---|---|
| `.flowkit/` | the runtime (`bin/`, `lib/`), third-party licenses, install manifest |
| `.claude/skills/*`, `.agents/skills/*` | the skills, for Claude Code and Codex |
| `.claude/agents/flow-reviewer.md` | fresh-eyes reviewer used by the review brief |
| `.claude/agents/flow-explorer.md` | read-only wide search on a small model, used by the Explore brief |
| `.claude/settings.json` | one `PreToolUse` hook on `Bash`, merged into existing settings |
| `.codex/hooks.json` | the same hook for Codex, merged into existing hooks — **Codex runs a project hook only after you trust it once: open Codex in the project and run `/hooks`** |
| `AGENTS.md` | a six-line managed pointer between `flowkit:start/end` markers (an existing `CLAUDE.md` gets only `@AGENTS.md`) |
| `.git/hooks/post-checkout` | installs the kit in a worktree the moment Git creates one; per clone, never shared |
| `flowkit.json` | project defaults — put your regression commands here |

**Keeping the pointer out of a team's repository.** Naming a per-developer install in a file
the team pulls asks them to follow a kit they do not have; that is why the pointer lives in
[the global files](#the-global-pointer). `flowkit skills` looks in both before reporting an
install that nothing names, and says which of them names it.

`AGENTS.md` is the single source of instructions: Codex reads it, and so does Claude Code
(v2.1.277+) when the project has no `CLAUDE.md`. If a `CLAUDE.md` already exists, Claude
Code ignores `AGENTS.md`, so `init` adds a three-line managed block importing it
(`@AGENTS.md`) instead of copying text or creating files. On Bedrock, or with telemetry
disabled, Claude Code cannot read `AGENTS.md` directly — create a `CLAUDE.md` containing
`@AGENTS.md`.

`init` decides three things by itself, and says what it decided:

- **Shared repository?** With more than one author in recent history, or a thin history and
  a remote others can clone, it installs *local*:
  hidden through `.git/info/exclude`, hook in `.claude/settings.local.json`, `CLAUDE.md`,
  `AGENTS.md` and `.claude/settings.json` untouched — `git status` stays clean and the
  skills still trigger from their descriptions. One author and no remote — a repository of
  your own — is installed into the tree. `--local` and `--shared` override it; a team opts
  into the tree explicitly, because that is what writes files other people pull.
- **A first `flowkit.json`** from what the project already runs — its typecheck, lint and
  test scripts, or the conventional command for pytest, Go, Cargo, Maven or Gradle —
  check-mode commands only. Review it; an existing file is never rewritten.
- **Skills only one runtime can see** (Claude Code does not read `.agents/`, Codex does not
  read `.claude/`) are bridged with a relative symlink so both find them and there stays
  one source. Under a local install the links are hidden like the rest.

Re-running `init` upgrades files it installed and never overwrites a file you edited
(it lists them under `kept`). Commit what it installs so the team and CI share it.

**Worktrees.** A local install is invisible to Git, so a new worktree would check out the
branch and get no kit at all. `init` therefore leaves a `post-checkout` hook in the clone's
own `.git/hooks`, and Git runs it in every worktree it creates: the worktree is linked to
the main checkout — the runtime, `flowkit.json`, every skill, the agent, the hooks — before
anyone opens it. In Git, not in a runtime's session hook, because the worktree may be
created by the other runtime, by an IDE or by `git` on a terminal. Later upgrades reach it
through the links, with no second step, while its runs and evidence stay under its own git
dir.

Two cases the hook cannot cover, and what happens then: a repository that moved its hooks
(`core.hooksPath`, as husky does) shares that directory with the team, so `init` reports the
gap instead of writing there; and a tool that creates the worktree with `--no-checkout`
never fires it. For both, one `init` in the worktree does the same job, and an `init` in the
main checkout re-links the worktrees that already point at it and adopts one that still
holds a copy from an older install: a copy whose files are untouched since the kit wrote
them, or already identical to the install's, is replaced by the link (`relinked`). What the
worktree owns — a path Git tracks, or a copy you edited — is never replaced, only listed
under `kept`.

Then set the project defaults once:

```json
{ "regress": [["npm", "test"], ["npm", "run", "typecheck"]] }
```

### Upgrade

```sh
git -C ~/flowkit pull
node ~/flowkit/bin/flowkit init        # in each project's main checkout
```

`init` upgrades what it installed and keeps what you edited. A worktree needs nothing: it
reaches the main checkout's install through its links. The engine (`verify`, `review`, the
hooks) runs from the files, so the next call already uses the new one; skill text is read
when a session loads it, so start a new session to work with the new skills.

### OpenCode: once per machine

OpenCode gets the kit as a plugin that runs from this checkout, so nothing is written into
any repository:

```sh
node bin/flowkit opencode install      # then: opencode reload
git config flowkit.enabled true        # in each repository that works with the flow
```

`install` writes three files into OpenCode's config directory (`$OPENCODE_CONFIG_DIR`, else
`~/.config/opencode`):

- a plugin loader, which re-exports `opencode/plugin.mjs` from this checkout, so a `git pull`
  here updates it;
- the two agents, `flow-explorer` and `flow-reviewer`, translated to OpenCode's permissions;
  re-run `install` after they change.

The plugin then does three things:

- It gates `git commit` in every repository, with the same decision Claude Code and Codex
  get. Without an active run, that lets every commit through.
- It puts `flowkit` on the PATH of every shell command.
- It adds the kit's skills only where `flowkit.enabled` is true and the checkout has no
  `.flowkit/` of its own.

The plugin blocks a call by throwing from OpenCode's `tool.execute.before` hook. That works
on OpenCode 2.3.2, but OpenCode's plugin docs do not describe it.

## Use

Ask for work as usual (`/flow add rate limiting to the login endpoint`, or just describe
it — the `flow` skill triggers on build/fix requests). The agent will:

1. **Size** it — S: contract in chat · M: `work/<id>/feature.md`, one screen ·
   L: spec, then vertical slices that each run as S or M. For M, the design comes before
   the code and is what the user says yes to: agreed test seams, up to three anticipated
   decisions, and tasks as tracer bullets — each one behaviour with its own proof, never a
   trailing "regressions" task; more than four, or a dependent chain, is L.
2. **Start** a run: `flowkit start <id> --config run.json` (tests, test command, scope).
3. **Implement** with the `tdd`, `lean-code` and `diagnosing-bugs` skills, in the same session; then
   `no-comments` strips the change's comments before it is verified, keeping only its keep-list —
   licence headers, behaviour forced from outside, public API docs, issue links, and flow or
   architecture that is still true — and `verify` lists any comment the change still adds. Each mistake found on the
   way — a bug's cause, a reproduced review finding, a correction, a regression — is queued for
   `guardrail`, which turns it into a lint rule in its own run once this one is verified.
4. **Verify**: `flowkit verify` — exit 0 or it is not done. When the change touches what a user sees and
   the project has a `drive-<app>` skill, the agent then drives the app on every device profile and
   attaches the evidence; `create-app-verification` generates that skill. When it touches
   `criticalPaths`, or is a small diff the agent does not trust, it names the one fact the change
   is safe because of and proves it with a script that runs the real code (blast radius); the
   fact, the script and its output go in the delivery.
5. **Cross-review** (M/L or risky work): `flowkit review`, which picks the runtime you are not; reproduce
   each finding with a failing test, fix, verify, review again. Then deliver.
6. **Pull request**, when asked: body from the `pr` skill — smallest visual, before/after
   evidence, and Merge Danger (one-way or two-way door, blast radius).

```text
flowkit verify add-rate-limit: VERIFIED
  ✓ scope
  ✓ red 0.5s
  ✓ green 0.4s
  ✓ regress-1 41.2s
```

### Who does what

```text
request
 └─ 1. size: S / M / L ................................ agent
      ├─ S: contract in chat, carries on
      └─ M/L: feature.md + design ..................... YOUR YES
 └─ 2. flowkit start (records the baseline) ........... agent
 └─ 3. TDD: red test → minimal code ................... agent
      └─ no-comments over the diff .................... agent
 └─ 4. flowkit verify ................................. TOOL (decides)
      ├─ trust boundary → security-audit .............. agent
      ├─ criticalPaths → blast radius ................. agent
      ├─ UI → drive-<app> on every profile ............ agent (evidence)
      └─ M/L → flowkit review by the other model ...... TOOL (picks the reviewer)
           └─ each finding → red test → fix ........... agent
 └─ 5. delivery: summary + verify + what is not covered  agent
      └─ commit / push / PR / merge ................... YOU ASK
 └─ queued guardrails, one rule per run ............... agent proposes → YOUR YES
```

**On its own, with nobody asking:**

- **New worktrees** get the kit from the `post-checkout` hook — except where the repository
  moved its hooks or has a `post-checkout` of its own (see Worktrees above).
- **`flowkit verify`** decides whether the work is verified: scope, red on the baseline, green
  on the candidate, the project's regressions, and no command rewriting the project.
- **`flowkit review`** picks the runtime that is not working, falls back to an adversarial
  instance of the same one, counts the rounds and says when to stop.
- **The commit hook** blocks `git commit` while the run is unverified, and also until it is
  reviewed when the project requires it (`review: "required"`, `criticalPaths`). In Codex,
  only once the user has trusted the hook with `/hooks`.
- **`flowkit commit-message`** writes the contract, what was executed, the review and the
  checkable trailers.

**The agent, following the skills:** sizing, the contract, TDD, diagnosing a bug, escalating
when `verify` fails twice, reproducing each finding with a failing test, driving the app, and
saving memory.

**Yours:**

- **The yes** to the contract and design (M), and to the spec and its slices (L).
- **Commit, push, PR and merge** — the agent never does them unasked.
- **Each guardrail:** the agent finds the mistake, writes the rule and shows it red and green;
  it lands only on your yes. So does adding ast-grep to a project, or an exception to a rule.
- **Raising the effort** (`/effort high`, or `model_reasoning_effort` in Codex) when the agent
  asks, after `verify` failed twice on the same cause — it cannot raise its own.
- **The on-demand skills:** `pr-review` for colleagues' PRs, `no-prose` to audit the agent
  prose, `slicing`, `research`, `grilling`, and the full `security-audit`.
  `create-app-verification` and `maintain-app-verification` the agent offers when needed.

**What stays after the work.** For small changes nothing is written to the repository: the
record is the commit. `flowkit commit-message` generates the part that should not depend on
memory — the contract as it was recorded *before* the change, what was executed, the
review, and checkable trailers — and the agent writes the subject and the why in the
repository's own style. Medium work keeps one document, `work/<id>/feature.md`: contract,
tasks with their observed evidence, the next step, and decisions. There is no separate
plan, task list or decision log; a decision earns an ADR only when it is hard to reverse,
surprising, and a real trade-off.

`flowkit status` shows attempts and time spent per run; every attempt is appended to
`history.jsonl` under `git rev-parse --git-path flowkit`, which is where all evidence
lives — written by the tool, never by the model.

## Skills in the kit

`skills.json` is the list of what ships, with each skill's role, origin and when it is
used; the installer installs exactly what it declares. In a project, `flowkit skills` shows
the state of each one per runtime: `installed`, `edited` (you changed it; upgrades leave it
alone), `project` (the project already had a skill of that name; never touched) or `missing`.

| Role | Skills |
|---|---|
| entry | `flow` (+ `sizing`, `briefs`, `verify` references) — this kit |
| core | `tdd`, `diagnosing-bugs`, `pr` — vendored · `lean-code` — this kit, ladder inspired by [Ponytail](https://ponytail.dev) · `no-comments` — adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack) (MIT) · `guardrail` — this kit, with steps from pstack's `correct` (MIT) |
| on demand | `create-app-verification`, `maintain-app-verification`, `no-prose` — adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack) (MIT) · `slicing` — this kit, adapted from `to-tickets` · `pr-review` — this kit, for colleagues' PRs: Correctness and, at a trust boundary, Security (`security-audit`), each defect tried as a failing test, and the one fact the change is safe because of proven by a run (pstack's `blast-radius`, MIT); plus Standards + Spec from `code-review` and a Lean axis · `comment-writer` — adapted from gentle-ai · `show-me` — vendored from [humanlayer/skills](https://github.com/humanlayer/skills) (MIT) · `security-audit` — vendored from [cloudflare/security-audit-skill](https://github.com/cloudflare/security-audit-skill) (MIT), loaded in guidance mode when a diff crosses a trust boundary · `codebase-design`, `code-review`, `grilling`, `retro`, `research`, `writing-for-agents` — vendored |

`flowkit skills` also reports **the instruction files**: which of `AGENTS.md`, `CLAUDE.md`,
`.claude/CLAUDE.md` and `.claude/rules/` exist, which runtime reads each — Claude Code reads
`AGENTS.md` only when there is no `CLAUDE.md`, or when that file imports it; Codex reads
`AGENTS.md` and nothing under `.claude/` — and whether a runtime is left with no
conventions at all (a file holding only the flowkit pointer does not count). A local
install never writes `AGENTS.md`, so on a shared repository without one the report will say
so: the conventions the team wants agents to follow belong in an `AGENTS.md` the team commits.

`flowkit skills` also audits **the project's own skills** — everything under `.claude/skills`
and `.agents/skills` that the kit did not install: which runtime can see each one (Claude
Code does not read `.agents/`), whether it has a description to trigger on, and whether it
does the same job as a kit skill. The project's version always wins: a same-name skill is
never overwritten, and the `flow` skill tells the agent to prefer the project's. Route the
ones that must be used to paths in `flowkit.json`:

```json
{ "projectSkills": [{ "use": "react-rules", "when": ["apps/web/", "*.tsx"] }] }
```

`comment-writer` is adapted from [gentle-ai](https://github.com/Gentleman-Programming/gentle-ai) (MIT).
Vendored skills are verbatim from [mattpocock/skills](https://github.com/mattpocock/skills)
(MIT, see `third-party/`); the pin in `skills.json` names the release and, when the copies
were taken past it, the upstream commit. The M contract template follows his agent brief.

Memory (Engram or any other tool) is optional: the `flow` skill uses it when present, for
where the work stands and what was tried. A durable fact the session learned — a decision, a
trap, a term, a new trust boundary — is promoted into the repository at delivery (a check, an
ADR, the glossary, the threat model, `AGENTS.md` or a path-scoped rule), since a memory tool lives on one machine and the
repository is what every runtime, machine and teammate reads.

## What it deliberately does not do

- **No agent orchestration.** Subagents are for wide searches, fresh-eyes review and
  truly independent slices, always with the five-part brief in `skills/flow/briefs.md`.
- **No judgement of test quality.** It proves red-before-green by execution. Whether a
  test is *meaningful* is for the `tdd` skill and the reviewer. A baseline failure that
  looks like a load error is flagged `?`, not rejected, because a change that introduces
  a module legitimately fails that way.
- **The commit gate is a check before the command, not a seal on the commit.** It requires
  the working tree to be the verified candidate, every staged path to be byte-identical to
  that candidate (so a stale `git add` cannot ship), and refuses hunk-picking modes
  (`--patch`, `--interactive`) during a run. It does not see commits made outside the
  agent's Bash tool, and an agent determined to bypass it can. Re-running
  `flowkit verify` in CI is the backstop for that.
- **The snapshot is what Git would commit.** Tracked files count even when `.gitignore`
  covers them (Git commits those too), and untracked ignored files never do, so
  `Verified-Tree` equals the commit's tree when the whole verified work is committed.
- **No sandbox.** Scope is checked after the fact. It catches a careless agent, not a
  hostile one; use your runtime's sandbox for that.
- **No code index.** Agentic search plus an explore brief first; add an index only if
  your own `history.jsonl` and session costs show exploration is the bottleneck.

## Develop

```sh
npm test
```
