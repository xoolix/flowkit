---
name: pr-review
description: Review someone else's pull request or branch along three separate axes — Standards, Spec and Lean (over-engineering) — and leave draft comments ready to post. Use when the user asks to review a PR, a colleague's branch, or "what do you think of #123".
argument-hint: "<PR number | branch | ref> [base]"
disable-model-invocation: true
---

# PR review

A review for work you did not write: three readings of the same diff, kept apart so none
masks the others, then comments a teammate would be glad to receive.

- **Standards** — does the code follow this repo's documented conventions and avoid the
  Fowler smells? From the `code-review` skill.
- **Spec** — does it do what was asked, no less and no more? From `code-review`.
- **Lean** — does it build only what the change needs? The `lean-code` ladder, applied to
  every unit the diff adds.

## 1. Pin the diff

Resolve what the user gave:

- A PR number or URL → `gh pr view <n> --json title,body,baseRefName,headRefName,author,url`
  then `gh pr checkout <n>` (or `gh pr diff <n>` when you must not switch branches).
- A branch or ref → the base is the second argument, else the repository's default branch.

Fixed point = merge-base with the base (`git merge-base <base> HEAD`). Confirm it resolves
and `git diff <fixed-point>...HEAD` is not empty before spawning anything.

## 2. Find the spec, or stand one in

Follow `code-review` step 2: issue references in the commits, a path the user gave, a spec
under `work/`, `docs/` or `specs/`. For a colleague's PR there is usually none. Then **the
PR description is the spec**: its stated intent, acceptance notes and screenshots are
what the Spec axis checks against. Say so in the report. An empty description is itself a
finding for the Spec axis ("nothing states what this should do").

## 3. Three sub-agents in parallel

Spawn all three in one message; each receives the diff command, the commit list and only
its own brief. They start with none of your context.

- **Standards** and **Spec**: exactly the briefs `code-review` step 4 defines, with the
  smell baseline pasted in full for Standards and the spec (or PR description) for Spec.
- **Lean**: paste the `lean-code` skill in full, then: "For every unit the diff *adds* — a
  file, module, class, function, parameter, option, dependency, abstraction — walk the
  ladder and report only where a lower rung already solves it: name the existing helper,
  stdlib call, framework feature or installed dependency that replaces it, and quote the
  hunk. Also report the listed smells (one-implementation interfaces, single-value
  parameters, one-line wrappers, tiny new files, unused 'reusable' helpers). Never report
  'could be simpler' without a named alternative, and never flag what the skill lists under
  'what lean never removes'. Under 400 words."

## 4. Report, three headings, no reranking

Present `## Standards`, `## Spec`, `## Lean`, each verbatim or lightly cleaned. Do not
merge or rerank findings across axes: a change can pass two and fail one, and that is the
information. End with one line per axis — count and worst finding — and say which spec
the Spec axis used.

## 5. Draft the comments

Turn the findings worth a human's attention into review comments with the
`comment-writer` skill: one per finding, anchored to a file and line, written to the
author as a teammate — the observation, why it matters here, and the concrete alternative
when there is one. Lean findings are suggestions unless they add a dependency; Standards
findings cite the standard; Spec findings quote the description line.

Show the drafts to the user. Post nothing unless asked; when asked, use
`gh pr comment` for the summary or `gh pr review --comment` for inline threads.
