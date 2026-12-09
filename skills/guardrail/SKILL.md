---
name: guardrail
description: Turn one mistake the agent made into a deterministic check in the project's own linter, proven red on the mistake and green on the repository, and propose it to the user. Use when a review finding reproduces, a bug's cause is found, the user corrects how the work was done, or verify fails on something the change broke.
---

# Guardrail

A mistake explained in prose is made again; a mistake a check catches is not. This skill takes
**one** mistake and leaves behind the cheapest deterministic check that would have caught it, in
the linter the project already runs, so the next agent and the next teammate hit a red line
instead of repeating it.

> The architecture class, the messages that name the fix, the ratchet and the dated exceptions
> come from [pstack](https://github.com/cursor/plugins/tree/main/pstack)'s `correct` skill,
> © 2026 Lauren Tan, MIT — see `third-party/pstack.LICENSE` in the kit.

## 1. Name the mistake

Write it down in one line: the code as it was written, where, and why it was wrong. Done when you
can quote the offending lines from the diff, the review finding or the user's correction.

## 2. Classify it

Assume the next contributor is an agent that sees only the files it opened, copies the nearest
example and takes the shortest path that compiles. Pick the first class that fits:

- **Architecture** — the wrong way exists because the codebase offers it: two ways to do one
  task, an internal module importable from outside, a list kept in sync by hand, dead code an
  agent copies. Remove the wrong way — one owner, one supported path, the old one deleted —
  and nothing is left to lint. Queue it like a rule (step 4): it is its own run.
- **Mechanical** — a fixed syntactic pattern, a banned API or import, an import shape, a file in
  the wrong place. It gets a rule: go on to step 3.
- **Type** — a type can make it impossible to write (a branded id, a union instead of a string,
  a required field). Make that change in the run you are in, and stop here.
- **Logic** — the right code and the wrong code look alike to a parser. The red test the trigger
  already produced is the guard. Stop here.
- **Judgement** — a call about naming, structure or fit that no check can make. Stop here, and
  say in the delivery that it was judged unencodable.

Done when you have said the class and why in one line.

## 3. Pick the rung

Read the project's lint configuration and its `lint` script first: a rule that already exists
but sits off or unwired is the cheapest fix of all. Read its `AGENTS.md` and `CLAUDE.md` too: a
prose rule that already says this is a rule nothing enforces, and once the check exists, delete
that prose in the same commit. Then stop at the first rung that catches the
mistake as written:

1. An option on a rule the project already runs.
2. A configured core rule — ESLint `no-restricted-syntax` (an AST selector) or
   `no-restricted-imports`; ruff `banned-api` for a Python import or attribute.
3. An `ast-grep` rule, for a Python code pattern ruff cannot express. Adding ast-grep to a
   repository that lacks it is a new dependency: it needs the user's yes the first time.
4. A local rule file, when no selector can say it.

The rule's `message` names what to use instead — the function, the module or the type, by name —
and why, in one sentence a teammate or an agent can act on without opening anything else. That
message is the only place the reason lives.

## 4. Queue it until the run that found it is verified

The rule changes the team's lint configuration, which is outside the scope of the change that
found the mistake. Keep the two apart:

- While that run is active, record the candidate: under `## Guardrails` in its `feature.md` for
  M work — the mistake, the class, the rung — or in the delivery for S work.
- Once that run is verified, give each rule its own run, `guardrail-<slug>`, through the `flow`
  skill as S work.

## 5. Prove it — red on the mistake, green on the repository

In the `guardrail-<slug>` run:

- **Red.** A rule test that feeds the mistake, exactly as it was written, to the linter and
  expects the rule to fire; it is the run's `tests`, so `verify` replays it red on the baseline,
  where the rule does not exist yet. ESLint: a test through its Node API (`new ESLint()` and
  `lintText` with the file path the mistake lived at). ast-grep: `ast-grep test` with the mistake
  as an invalid case and the corrected code as a valid one.
- **Architecture.** No rule exists to fire. The run's test uses the wrong way exactly as the
  mistake did — the import, the second helper, the hand-synced entry — and expects it to be
  gone: the import does not resolve, the typecheck rejects it, the list is derived. It fails on
  the baseline, where the wrong way still exists, and passes once it is removed.
- **Green.** The project's whole `lint` passes on the current code. `verify` sees that only
  through `regress`: when `regress` in `flowkit.json` does not run the lint command the rule
  lives in, add it before `flowkit start`, and tell the user you did. When existing code breaks
  the rule, show the user every hit and offer three ways: fix those sites in this run, narrow the
  rule, or ratchet it — record the existing hits with the linter's own suppressions (ESLint
  `--suppress-rule`, which writes `eslint-suppressions.json`; ruff `--add-noqa`; an
  `ast-grep-ignore: <rule-id>` on each hit's line in ast-grep) so only new code fails. Never ship a rule the repository already fails.

A later exception goes on the offending line, with the linter's disable directive, a reason and an
expiry date, and only with the user's yes.

Done when `flowkit verify` exits 0 for the `guardrail-<slug>` run.

## 6. Propose it

Show the user the rule, its message, the mistake it catches, and the `verify` summary — or, for
architecture, what was removed and what callers use now. On the user's yes, commit it on its own
as `chore(lint): <what the rule forbids>`, or `refactor: <the wrong way removed>` for
architecture, in the same pull request as the change that found it; the body names the mistake. On a no, drop it and leave the
lint configuration as it was.
