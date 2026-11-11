# Subagent briefs

A subagent starts from zero: it has none of this conversation, none of what you read,
none of what the user decided. Whatever it needs must be in the brief. Subagents exist to
protect your context or to look with fresh eyes — not to hold a role. If the next step
needs what you already know, do it yourself.

Every brief has the same five parts. Fill all five; write it so it would make sense to a
contractor who has never seen the repository.

```
GOAL: <the one outcome wanted, and what it is for>
KNOWN: <facts already established — paths, names, decisions, constraints — so it does not rediscover them>
LOOK AT: <files, directories or commands to start from>
DONE WHEN: <the condition that ends the task>
RETURN: <exact shape of the answer, and a word limit>
```

End every brief with: `If you lack something you need, return NEEDS_CONTEXT with the
specific question instead of guessing or exploring widely.`

## Explore — a wide search that would flood your context

Use when answering means sweeping many files and you only need the conclusion. Send it to
the `flow-explorer` agent: read-only, on a small fast model, because you read every anchor it
returns before acting on it and a wrong one is cheap to catch. Ask for conclusions with
`file:line` anchors, never file dumps. Launch several in one message when the questions are
independent.

```
RETURN: at most 300 words. For each finding: path:line, one sentence. Then "Not found:" for
anything you looked for and did not find. No code listings.
```

## Review — fresh eyes on a verified diff

Prefer `flowkit review --by <the other runtime>`: a different model finds different
defects, and the tool records the findings. This brief is the fallback when the other CLI
is unavailable. Use the `flow-reviewer` agent. Give it only the contract, the scope and how to see the
diff — not your reasoning, not your summary of what you did. A reviewer told to find
problems will find some, so the brief limits what counts.

```
GOAL: find defects in this change before it ships.
KNOWN: contract is work/<id>/feature.md (or pasted below). Scope: <paths>. The change's own
  tests and the project regressions already pass; do not re-run them to confirm that.
LOOK AT: `git diff <baseline-or-base-branch> -- <scope>` and the files it touches.
DONE WHEN: you have checked every behaviour (B1…) and every Unchanged line against the code.
RETURN: only gaps that affect correctness or the stated contract: a behaviour not actually
  implemented, an Unchanged line broken, a test that cannot fail, an unhandled input at the
  public interface, a security or data-integrity hole. Each finding: severity (high/medium),
  path:line, the behaviour id it violates, and a concrete failing input or scenario.
  No style, naming or "consider" findings. "No findings" is a valid answer.
```

Treat each finding as a claim to reproduce, not a verdict: write the failing test for it.
If it goes red, fix it and verify again. If you cannot make it fail, tell the user why you
are dismissing it.

## Reproduce — one finding, one failing test, in parallel

A review round that returns two or more high or medium findings is reproduced in
parallel, one subagent per finding, each in its own worktree. Reproducing them one after
another in this session is what makes a round take an hour and fills your context with
test output; the findings are independent claims and can be tried at the same time. A
single finding you reproduce yourself.

It runs on the session's model, never a cheaper one. A reproducer that gives up too early
returns `CANNOT`, and a `CANNOT` is how a real finding gets dismissed: nothing after it
would catch the mistake.

The subagent does not fix anything and does not judge the finding: it either produces a
test that fails on the current code for the scenario described, or reports that it could
not. Give it the finding verbatim as the reviewer wrote it.

```
GOAL: write the test that fails on the current code for this review finding, so the fix
  can be made against something that goes red.
KNOWN: contract <path or pasted>. The finding, verbatim: <severity, file:line, behaviour,
  description, scenario>. Test command: <argv>. Existing tests for this area: <path(s)>;
  add to them in the style they use. Do not change code outside the test file. Do not fix.
LOOK AT: <the file:line of the finding and the test file(s)>.
DONE WHEN: the test runs and fails for the reason the finding describes — or you have tried
  the scenario and two variants of it and the code behaves correctly.
RETURN: RED with the test file path, the test name and the last 10 lines of the failing
  output; or CANNOT with the inputs you tried and what the code did instead. At most 100
  words besides the output.
```

Launch all of them in one message. Then, for each `RED`, bring the test into the
workspace, fix the code until it passes, and continue; for each `CANNOT`, say to the user
which finding you are dismissing and what was tried — the subagent's attempt is the
evidence. A test that goes red without exercising the described scenario (it fails on a
missing import, a typo, a wrong fixture) is not a reproduction; read it before trusting it.
When all fixes are in: `verify`, then `review` again.

## Slice — independent implementation in parallel

Only when slices share no files and no undecided interface. Otherwise implement them
yourself, in order. Run each in its own worktree, and give it:

```
GOAL: implement slice <n>: <title> — <the end-to-end behaviour it delivers>.
KNOWN: contract <path>; interface decisions already made: <signatures, names, formats>;
  project test command: <argv>; conventions that matter here: <2–4 lines>.
LOOK AT: <entry files>.
DONE WHEN: `flowkit verify` exits 0 for a run you start with scope <paths>.
RETURN: one of DONE | DONE_WITH_CONCERNS | NEEDS_CONTEXT | BLOCKED, then the flowkit verify
  summary verbatim, then at most 100 words on anything the integrator must know.
```
