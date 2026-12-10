---
name: pr-review
description: Review someone else's pull request or branch for what breaks — Correctness, and Security when it crosses a trust boundary — and for Standards, Spec and Lean, each a separate axis; defects are tried as failing tests before they become draft comments. Use when the user asks to review a PR, a colleague's branch, or "what do you think of PR 123".
argument-hint: "<PR number | branch | ref> [base]"
disable-model-invocation: true
---

# PR review

> The Correctness brief's search beyond grep and its one safety fact are adapted from
> [pstack](https://github.com/cursor/plugins/tree/main/pstack)'s `blast-radius`, © 2026 Lauren
> Tan, MIT — see `third-party/pstack.LICENSE` in the kit.

A review for work you did not write. Its first job is to find what breaks before it
merges; the rest is how the change reads. Each axis is a separate reading of the same
diff, so none masks the others, and the result is comments a teammate would be glad to
receive.

- **Correctness** — what input, state or sequence makes this change wrong? Always runs.
- **Security** — what can an attacker reach through it? Runs when the diff crosses a trust
  boundary, with the `security-audit` skill.
- **Standards** — does the code follow this repo's documented conventions and avoid the
  Fowler smells? From the `code-review` skill.
- **Spec** — does it do what was asked, no less and no more? From `code-review`.
- **Lean** — does it build only what the change needs? The `lean-code` ladder, applied to
  every unit the diff adds.

## 1. Pin the diff, in a worktree of its own

Every axis reads the code around the diff, not only the diff, and a reproduction writes
files: work in a throwaway worktree, so the user's own checkout and its uncommitted work
stay untouched. `git worktree add --detach "$(mktemp -d)/pr-<n>"`, then, inside it:

- A PR number or URL → `gh pr checkout <n> --detach` — gh fetches the head from the PR's
  own repository, which need not be `origin` (a personal fork often is). Then
  `gh pr view <n> --json title,body,baseRefName,baseRefOid,author,isCrossRepository`; the
  fixed point is `baseRefOid`, fetched with `git fetch <the PR's base remote> <baseRefOid>`
  when it is not already present.
- A branch or ref → check it out detached; the base is the second argument, else the
  repository's default branch, and the fixed point is `git merge-base <base> HEAD`.

Confirm the fixed point resolves and `git diff <fixed-point>...HEAD` is not empty before
spawning anything.

## 2. Find the spec, or stand one in

Follow `code-review` step 2: issue references in the commits, a path the user gave, a spec
under `work/`, `docs/` or `specs/`. For a colleague's PR there is usually none. Then **the
PR description is the spec**: its stated intent, acceptance notes and screenshots are
what the Spec axis checks against. Say so in the report. An empty description is itself a
finding for the Spec axis ("nothing states what this should do").

## 3. Find the standards and the trust boundaries

`code-review` step 4's Standards brief takes a list of standards sources that its step 3
builds. This skill has to build it too: without it the axis reviews against Fowler's smells
alone and never sees what the team actually wrote down — which, in a repo that keeps its
conventions in `AGENTS.md` or `.claude/rules/`, is the whole standard.

Search for every file that says how code should be written here: `AGENTS.md`, `CLAUDE.md`,
`.claude/rules/*`, `CODING_STANDARDS.md`, `CONTRIBUTING.md`, and whatever a repo keeps
beside them. Two rules from `code-review` step 3 bind the axis: **the repo overrides** the
smell baseline wherever the two disagree, and a baseline smell is always a judgement call,
never a hard violation.

Then read the diff for the trust boundaries it crosses: authentication or authorization,
input parsed from outside, one tenant's or user's data reachable by another, secrets, IAM
or infrastructure-as-code, an LLM fed untrusted text or given tools — and any path in the
`criticalPaths` of the user's checkout, read from its `flowkit.json` rather than the
worktree's: a local install keeps that file out of Git, so the worktree may have none.
Name each one; that list decides the Security axis.

## 4. Four or five sub-agents in parallel

Spawn them all in one message, in the foreground, on the session's model; each receives
the worktree path, the diff command, the commit list and only its own brief. They start
with none of your context.

End every brief with: "You are the sub-agent for one axis. Report your findings and stop:
do not spawn further agents, and do not invoke a review skill." The Security brief alone
names its exception, `security-audit`. A sub-agent told to review a diff will otherwise
load a review skill and fan out again — an open bug upstream, and these briefs are ours to
close it in.

- **Correctness** — always, on the session's model: a miss here is a defect that merges,
  and nothing after this review would catch it. Give it the PR description, then: "Attack
  this change. For every behaviour it adds or alters, find the input, state or sequence
  that makes it wrong: empty, missing and boundary values; error, retry and timeout paths;
  partial failure halfway through a write; concurrency and ordering; data already stored in
  the old shape; resources opened and not released. Look outside the diff too: grep for the
  callers of every function, type, endpoint, event or config key whose signature or
  contract the diff changes, and report each caller it did not update. Then look where grep
  stops: the source of each library the diff calls, at the pinned version in the lockfile and
  with any local patch; when things run — ordering, async callbacks, teardown; data another
  program reads — a JSON response, a database column, a wire format, a file another language
  parses; a feature flag; code two or three hops downstream. Name the one fact the change is
  safe because of — most risky-looking changes rest on a single one — and place it on this
  ladder: said, pointed at its file:line, walked the failing case step by step and it
  does not reach, ran a script or test against the real code that fails loud if the fact is
  false, reproduced in the running app. You read only: take it as far as walked, then write
  the script that would prove it — do not run it — and report the fact as unproven, with the
  script and the rung it reached. Each finding:
  severity (high = wrong result, lost or corrupted data, crash on a reachable path; medium
  = wrong on a realistic edge; low = everything else), file:line, the scenario as input →
  wrong outcome, and the test that would fail. Mark each one `introduced` — the diff
  creates it, or makes an older defect reachable — or `pre-existing`, when the same
  scenario already fails on the base. Report nothing you cannot give a scenario for. Then
  list the claims you examined that held. One finding per entry, no preamble."
- **Security** — when step 3 named a trust boundary or a `criticalPaths` match; otherwise
  skip it and the report says why, naming what the diff touches. The brief: "Load the
  `security-audit` skill in guidance mode — not the full audit: no phases, no output
  directory, no files — and review only this diff for the attack classes of these
  boundaries: <the list from step 3>. Source only: read, never build, run or install. Each
  finding: severity on the Correctness scale (what `security-audit` grades critical is
  high), file:line, who the attacker is, the entry point, the scenario, and `confirmed` from
  the code or `needs_validation` with the exact fact still missing, and `introduced` or
  `pre-existing` as in the Correctness brief. One finding per entry, no preamble." Its
  closing line is "do not spawn further agents, and do not invoke a review skill other than
  `security-audit`."
- **Standards** and **Spec**: exactly the briefs `code-review` step 4 defines — for
  Standards, the standards-source list from step 3 **and** the smell baseline pasted in
  full; for Spec, the spec (or PR description) — except their word cap, so no finding is
  cut off: end each with "One finding per entry, no preamble." instead.
- **Lean**: paste the `lean-code` skill in full, then: "For every unit the diff *adds* — a
  file, module, class, function, parameter, option, dependency, abstraction — walk the
  ladder and report only where a lower rung already solves it: name the existing helper,
  stdlib call, framework feature or installed dependency that replaces it, and quote the
  hunk. Also report the listed smells (one-implementation interfaces, single-value
  parameters, one-line wrappers, tiny new files, unused 'reusable' helpers). Never report
  'could be simpler' without a named alternative, and never flag what the skill lists under
  'what lean never removes'. One finding per entry, no preamble."

## 5. Reproduce before you comment

A finding is a claim until a test fails on it. A wrong claim posted on a colleague's PR
costs the next right one its hearing, so every introduced high or medium Correctness and
Security finding is tried as a failing test in the worktree before it becomes a comment:

- A PR from a fork (`isCrossRepository`), or from outside the team, is code nobody has
  vetted: ask the user before running any of it. Until they say yes, its findings stay
  unreproduced and its safety fact unproven.
- Run the Correctness sub-agent's safety-fact script here, under the same rule, and record
  the rung the fact reached: ran, or still unproven and why. When the fact shows in what a
  user sees and the project's `drive-<app>` skill maps that feature, drive it there too: the
  fact is then reproduced in the running app.
- Run the project's own test command. Each worktree has its own dependencies — the
  project's frozen install from its lockfile (`npm ci`, `uv sync --frozen`), or a copy of
  the main checkout's (`cp -cR` clones it on APFS) — never a link: test setup that
  generates into them (a Prisma client, a build cache) would write into the user's
  checkout and into the other reproducers'. When the suite cannot run there, the finding
  stays unreproduced — say so.
- A single finding you reproduce yourself. Two or more run in parallel, one sub-agent per
  finding, each in its own worktree of the PR head, with the Reproduce brief in
  [../flow/briefs.md](../flow/briefs.md): the PR description stands in for the contract,
  and the sub-agent stops at `RED` or `CANNOT` — the fix is the author's.
- A test that goes red on a missing import, a typo or a wrong fixture is not a
  reproduction: read it before trusting it.

The tests stay local. Never push to the author's branch and never commit in their name:
a reproduced finding reaches them as a comment with the test in it.

## 6. Report, five headings, no reranking

Present `## Correctness`, `## Security`, `## Standards`, `## Spec`, `## Lean`, in that
order, each verbatim or lightly cleaned. Do not merge or rerank findings across axes: a
change can pass four and fail one, and that is the information. Mark each Correctness and
Security finding **reproduced** (the test name), **not reproduced** (what was tried, or why
it could not run) or **not tried** (low). Open `## Correctness` with the safety fact and the
rung it reached, as step 5 left it. Pre-existing findings go last under their axis,
under **Pre-existing — not this PR's**: true, and worth knowing, but not the author's to
fix here. End with one line per axis — count and worst
finding — and say which spec the Spec axis used.

## 7. Draft the comments

Turn the findings worth a human's attention into review comments with the
`comment-writer` skill: one per finding, anchored to a file and line, written to the
author as a teammate — the observation, why it matters here, and the concrete alternative
when there is one.

- A reproduced finding is stated as a fact, with the failing test pasted in so the author
  can run it. A reproduced high is the one finding that justifies requesting changes.
- A finding that was not reproduced is written as a question that names its scenario
  ("what happens here when the list is empty?"), never as an assertion.
- A pre-existing finding is never drafted against the author: it is not their change.
  Offer it to the user as an issue of its own; a PR that only makes it reachable has it
  marked introduced, and it is the author's.
- Lean findings are suggestions unless they add a dependency; Standards findings cite the
  standard; Spec findings quote the description line.

Show the drafts to the user. Post nothing unless asked; when asked, use
`gh pr comment` for the summary or `gh pr review --comment` for inline threads.

## 8. Clean up

Remove the worktrees once the drafts are shown — `git worktree remove --force <dir>` for
each — after copying out any reproduction test the user wants to keep.
