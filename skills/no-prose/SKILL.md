---
name: no-prose
description: Audit the prose agents read in a repository — AGENTS.md, CLAUDE.md, rule files, the project's own skills — claim by claim. Deletes what restates the code, hands what a check can enforce to guardrail, keeps only the judgement calls, trimmed. Use when asked to audit, prune or slim those files, or when they have grown past what an agent reads closely.
---

# No prose

> Adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack)'s `no-prose`, ©
> 2026 Lauren Tan, MIT — see `third-party/pstack.LICENSE` in the kit. The three classes and
> enforce-before-delete are theirs. The blinded ablation eval that prunes what survives is left
> out: it needs several isolated runs per condition, and a survivor in doubt goes to the user
> instead.

A rule an agent reads in prose is a rule it may skip; a rule a check enforces is not. And every
line of an always-on file is paid on every turn, whether it bears on the task or not. This skill
leaves the prose that only judgement can carry, and moves the rest to where it is enforced or
already true.

## 1. Inventory

Scope is what the user names, else the repository root. List every agent-facing file Git
tracks: each directory's `AGENTS.md` and `CLAUDE.md`, `.claude/rules/**`, `.cursor/rules/**`,
every skill the project keeps — `git ls-files '*SKILL.md'`, so `.agents/skills/`,
`.claude/skills/` and any other directory with the files beside them — and the architecture or
spec docs those files point an agent at. The kit's skills are installed per developer and hidden
from Git, so they are not the project's prose. Record each file's bytes before and after.

## 2. Classify claim by claim

A file mixes classes; classify each claim — a rule, a fact, an instruction — not the file:

- **Restates** — the code, a type, a package script, config, the directory layout, or a check
  the linter, compiler or a test already enforces says the same.
- **Enforceable** — a deterministic check could catch the violation: a lint rule, a type, a
  test, a CI step.
- **Judgement** — only reading the situation decides it: a trade-off, a domain trap, the reason
  behind a choice no config confesses.

## 3. Act on each class

- **Restates:** delete it, citing the source that makes it redundant — the `file:line`, the
  command, the rule id — after reading that source: a deletion that rests on what the code
  probably does is a guess.
- **Enforceable:** queue it for the `guardrail` skill, one item per claim, each its own run
  `guardrail-<slug>`. The prose is deleted in the same commit as its check, never before: until
  the check exists and passes, the prose is the only thing holding the rule.
- Operational, security and policy rules — who may deploy, what never reaches a log, which data
  stays in which region — stay as they are until a real check enforces them, whatever their
  class.
- **Judgement:** keep it, rewritten with `writing-for-agents`: one meaning in one place,
  positive wording, the leading word over the paragraph. A judgement call that matters only for
  some tasks moves out of the always-on root files into the skill or the path-scoped rule for
  those tasks.

## 4. Report and propose

- Per file: bytes before and after.
- Each deleted claim with the source it restated.
- The guardrail queue, in the order you would take it.
- Each kept claim in doubt, with why — the user decides those, since nothing here measured
  whether they change what an agent does.

The edits land as one commit, `docs(agents): …`, on the user's yes, on the branch the others are
cut from: a change to how agents work disappears when the feature branch does. The guardrail
queue follows, one run and one commit per check.
