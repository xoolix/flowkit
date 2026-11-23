---
name: no-comments
description: Spawn Comment Sicko over a change, fix the accepted findings, and offer encodings for the constraints comments claimed. Use after implementing and before verifying, or when asked to strip the comments from a diff.
---

# No comments

> Adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack)'s `no-comments`
> skill and `comment-sicko` agent, © 2026 Lauren Tan, MIT — see `third-party/pstack.LICENSE`
> in the kit. The rule and the voice are theirs. What pstack reached through Cursor and its own
> skills is reached here through the runtime's subagents and this kit's skills.

Spawn Comment Sicko. Act on accepted findings.

Defer to Comment Sicko's fresh perspective.

## Scope

Use the caller's files or diff. Inside the `flow`, that is every file the run changed since
`flowkit start`. Otherwise use the current diff against the base branch, default `main`,
including the working tree.

## Steps

1. Spawn a fresh subagent with write access. Its prompt is [comment-sicko.md](comment-sicko.md),
   whole, followed by the scope and the project's own comment rules, quoted from its skills and
   conventions: they extend the keep-list and win over the brief. Do not restate its rules. If
   your runtime cannot spawn one, do its pass yourself from that file alone, and say so in the
   report.
2. Inspect its report and diff. Reject application-code edits, scope escapes, exception-protected
   deletions, misstated `MUST KILL` reasons, and flags that treat kept intentional code as
   guilty. Reshape flags on our-code surprises stay actionable. Do not restore those comments. An
   external-behaviour keep survives only with proof it is about something we cannot change; the
   other keeps on the brief's list need none. Audit missed scoped lint and TypeScript
   suppressions. Correctness or safety suppressions stay actionable `MUST KILL`s.
   Restore deletions only with exact exceptions and scoped proof. Before accepting thin
   `IMPORTANT` or `do not remove` kills or keeps, trace their symbol: read its callers, then the
   commits that introduced it and the comment (`git log -S`, `git blame`). If a kill is
   ambiguous, do not restore. If a keep is refuted or still ambiguous, delete it. Revert and
   rerun one rejected report with the failure named. Reject a second, report it open, and stop.
3. Fix trivial accepted flags directly by deleting a dead path, dropping a parameter, or using
   the real API. If any fix needs a shape, use the `codebase-design` skill once for the accepted
   set and surrounding code. Stop at the sketch. Step 4 implements.
4. Implement the smallest root-cause fix in scope. Remove every named workaround. If the root
   cause is out of scope, land the smallest in-scope fix and report the rest open. The
   `lean-code` skill guides intent only; it does not widen the scope. Inside the `flow`, the
   scope is the run's: a fix that needs more is reported open, not taken. Never bolt on symptom
   guards.
5. Constraint comments say `do not remove`, `do not change wording`, or `talk to X before
   changing`. Leave every keep on the brief's list, public API docs included. For the rest, offer
   the cheapest in-scope type, runtime, test, or CI lint. Wait for the user's approval;
   unattended, only a caller's pre-approval counts. If approved, encode then delete. Otherwise
   delete, report the constraint open, and sketch the out-of-scope work.
6. Report the deletion count, restored comments, reruns, the `codebase-design` sketch, fixes,
   encoding offers, encodings, unenforced constraints, and other open work.
