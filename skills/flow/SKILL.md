---
name: flow
description: Take a coding request from intake to verified delivery in this session — contract sized to the work, test-first implementation, deterministic verification with flowkit. Use for any feature, fix or refactor the user asks you to build.
argument-hint: "[what to build or fix]"
---

# Flow

You do the work in this session, with the context you already have. Nothing here is a
phase to hand to another agent. The only thing you may not do yourself is decide that
the work is verified: `flowkit verify` decides that, from what it executes.

`flowkit` is the kit's command. Where a plugin installed the kit it is on the PATH; in a
checkout that has its own `.flowkit/`, run it as `node .flowkit/bin/flowkit`.

## 1. Intake — size the work, then write only the contract that size needs

Read the code the request touches before asking anything. Ask the user only product
decisions you cannot settle from the code; look facts up yourself.

When the fact you are missing lives outside the repository — what a dependency actually
does, what an API guarantees, what a spec requires — and the answer would change the size
or the design, settle it first with the `research` skill: a background agent reads the
primary sources while you keep working, and leaves one cited Markdown file in the repo.
Guessing at that point is what turns an M into three review rounds.

Pick the size from [sizing.md](sizing.md) and say which one you picked and why, in one line:

- **S** — you could describe the diff in one sentence. Contract: 2–5 lines in chat. No file.
- **M** — two or more meaningful steps, or progress worth recovering if this session
  ended now; still one reviewable PR. Contract, tasks and evidence in one document,
  `work/<id>/feature.md`, short enough that the user actually reads it. Say in one line
  that you created it and how many tasks it has. Get a yes before implementing — and when
  the change has a shape (a component tree, a call flow, a file layout), show it with the
  `show-me` skill: a diff of the tree or a Mermaid flow gets a better yes than prose.
- **L** — more than one PR's worth, or unknowns that need deciding. Write the spec, then
  slice it with the `slicing` skill. Each slice then runs through this flow as S or M.

A contract states observable behaviour at a public interface, what must stay unchanged,
and what is out of scope. For a bug use Current / Expected / Unchanged. No Given/When/Then
ceremony, no restating the request, nothing a reader would skip.

### The project's own skills come first

This kit's skills are generic. A repository's own skills carry what is specific to it —
its stack's conventions, its domain traps, how its team writes — and they win:

- Before implementing, look at the skills available to you and load every one whose
  description matches the code or domain you are about to touch. `flowkit start` prints
  the ones the project has routed to paths (`projectSkills` in `flowkit.json`), and
  `flowkit verify` names those that cover the files you actually changed — if one appears
  there that you did not use, read it now and re-check your change against it.
- When a project skill does the same job as one of this kit's (its own `tdd`, a `diagnose`
  next to `diagnosing-bugs`, a `grill-me` next to `grilling`), use the project's.
- `flowkit skills` audits them: which runtime can see each one, whether
  its description lets it trigger, and which duplicate a kit skill. Tell the user about a
  skill that matters and that you cannot see — do not work around it silently.

## 2. Design the work (M), then start the run — before touching code

For M work the contract alone is not what the user says yes to; the design is, and it is
done before any code, not discovered task by task while implementing. Fill these sections
of `feature.md`, in this order, and show the result for the yes:

- **Seams under test** — the public interfaces the tests will exercise. A test at an
  unagreed seam is a test that will be argued about later; agree them now.
- **Design** — up to three decisions you can see coming: reuse this or build that, where
  the state lives, which boundary moves. Each with its reason. When one has a shape (a
  component tree, a call flow, a file layout), show it with `show-me` as a diff of the tree
  rather than describing it. What you cannot see yet is not a decision; leave it to
  Decisions as it comes up.
- **Tasks** — tracer bullets: each one cuts through every layer a single behaviour needs
  and is demonstrable on its own, with its seam and its proof named up front. Declare
  `blocked_by` when a task truly needs another first; a prefactor that makes later tasks
  easy is its own task and goes first. Regressions and review are not a task — `verify`
  does that at the end. More than four tasks, or tasks that depend on each other in a
  chain, means this is L: say so and use the `slicing` skill instead.

Then write the run config to a temp file and start. This records the working tree as the
baseline every later claim is checked against. See [verify.md](verify.md) for the fields.

```sh
flowkit start <id> --config <file.json>
```

Put the contract in the config so it is recorded *before* the code exists: `contractText`
(the S lines, verbatim) or `contract` (the path of the M document). That is what later
reaches the commit; a contract that only lived in the chat is gone when the session ends.

`tests` lists the test files you will add or change; `testCmd` is the project's real
command that runs them; `scope` is where you expect to make changes. If the work grows,
close the run and start a new one with the wider scope — say so to the user; do not
quietly widen it.

## 3. Implement

- Use the `tdd` skill: one behaviour → one failing test → minimal code, at a public seam.
  Expected values come from the contract, never from the code under test. A test earns its
  place when it fails when the behaviour breaks and keeps passing when only the internals change.
- While implementing, run only the tests for what you changed; a passing test is not re-run for
  reassurance. When the project's `regress` (`flowkit start` prints it) includes the full suite,
  the suite runs inside `verify`, once. When it does not — no `regress`, or only a linter — run
  the full suite once before `verify`, and name the gap in the delivery: `verify` passes a change
  that breaks a test it never runs. A bug that is hard to reproduce, or a risky change such as a
  migration, earns as much checking as it needs — that is what the blast-radius step is for.
- Do what was asked. Other work worth doing that you noticed goes on a list in the
  delivery, untouched.
- Use the `lean-code` skill before adding any abstraction, dependency or file.
- Use `diagnosing-bugs` the moment a fix does not work first time; do not guess twice.
  Fix where the system first went wrong, not where it surfaced: a guard, a retry or a swallowed
  error is a fix only when the state it handles is legitimate — otherwise find what produced it.
- Every mistake of yours becomes a check: when `diagnosing-bugs` finds the cause of a bug —
  including one a colleague found in PR review or one that reached production — or when the
  user corrects how you did something, take that mistake to the `guardrail` skill. It is
  queued under `## Guardrails` in `feature.md` (M) or in the delivery (S), and built in its
  own run once this one is verified.
- When the tests pass, run the `no-comments` skill over every file the run changed, and act
  on what it accepts, before `verify`. Verify then judges the change as it will be committed.
  `verify` lists every comment line the change adds; one still on that list is either a keep
  `no-comments` accepts — flow or architecture that is true today, or its keep-list — or it goes.
- For M work, keep `feature.md` current as you go: check a task only after you observed its
  proof, write the proof beside it, and update **Next** before you stop for any reason.
- Stay in this session. Delegate only per [briefs.md](briefs.md): a wide search whose
  output would flood your context, a fresh-eyes review of the diff, or a slice that is
  truly independent. Always send the brief format from that file — a subagent starts
  with none of your context.

## 4. Verify — evidence, not assertion

```sh
flowkit verify
```

It replays your tests against the baseline (they must fail there), runs them on your
candidate (they must pass), checks every changed file against the scope, runs the
project regressions, and confirms no command rewrote the project. Exit 0 is the only
thing that means verified.

- A failure is information: fix the cause and verify again. Never edit the config, the
  tests or the scope to make a failure go away, and never report success without exit 0.
- A test that passes and fails on the same code is **flaky**, and a flaky test is a defect:
  it teaches the loop to rerun instead of fixing, and a red or a green from it proves
  nothing. Find its cause with `diagnosing-bugs`, whose loop raises the failure rate until
  the cause shows, and fix that. Rerunning until green, a sleep, a retry or a skip only
  hides it. When the cause stays unknown, tell the user what you tried and propose deleting
  the test; delete it only on their yes, and say why in the commit.
- `?` on the red step means the baseline failed to *load* rather than failing an
  assertion. That is fine only when the change introduces the missing module; otherwise
  your test does not exercise the behaviour yet.
- When `verify` fails twice on the same cause — even when `diagnosing-bugs` found the cause
  and only the fix keeps failing — escalate in this order, cheapest lever first, never a
  third attempt at the same fix:
  1. Attack the premise: write down, in one sentence, what every failed attempt assumed, and
     test it with an observation that would come out differently if it were false. A premise
     the evidence contradicts is the cause; the fixes were never the problem.
  2. Check that the test exercises the behaviour: a check that can say yes or no for the
     right reason is worth more than a stronger model guessing.
  3. Ask the user to raise the effort one level — `/effort high` in Claude Code, or
     `model_reasoning_effort` in Codex. You cannot raise your own.
  4. Still failing: say a bigger model is warranted, with what was tried and what each
     attempt showed.
- A regression `verify` reports that your change caused — a typecheck, lint or test that
  passed on the baseline — is a mistake for the `guardrail` skill once you have fixed it,
  unless a rule already caught it.
- `tests: []` is legitimate for refactors and config work. Say plainly that nothing
  proved red-before-green.

### Drive the app — when the change touches what a user sees

Once `verify` passes on a change a user can see, look for the project's `drive-<app>` skill.
When its feature map covers what you changed, drive that feature on every profile the skill lists
— on `local`, and on staging when the user asks — and put the evidence in the delivery and the
pull request, with each profile it could not reach and why. This is evidence, not the verdict:
`flowkit verify` already gave that, and a journey that fails is a bug to fix and verify again.
When the map does not cover the feature, say so and offer to add it. When the project has no
`drive-<app>`, offer the `create-app-verification` skill once; when a journey fails for a reason
the map does not mention, offer `maintain-app-verification`.

### Security review — when the diff crosses a trust boundary or touches the threat model

When the repository keeps a threat model (`THREAT_MODEL.md`, `docs/threat-model.md`, or wherever
its `AGENTS.md` points), open it before deciding whether this step runs: its boundaries are the
ones the diff is checked against.

Run it when the verified diff crosses a trust boundary — authentication or authorization, input
parsed from outside, one tenant's or patient's data reachable by another, secrets, IAM or
infrastructure-as-code, an LLM fed untrusted text or given tools — touches `criticalPaths`, or
touches anything the threat model lists, such as a dependency outside `criticalPaths`. Load the `security-audit` skill in guidance mode and review the diff with the
attack classes for those boundaries. The review reads source only, as the skill requires. Each
confirmed or needs-validation finding is a claim to reproduce with a failing test, exactly like a
cross-review finding below; the reproduction is your own test through `flowkit verify`. The
full audit, all six phases, is the user's call: offer it for a project, never start it in a run.

When the repository has a threat model, it stays as current as the code: a diff that adds an
entry point, a data flow, a dependency or a trust boundary the model does not list queues the
model's update under `## Promotions`. A repository without one gets nothing queued: it is told so
once, when a diff first crosses a boundary, and offered a draft built with `security-audit`'s
reconnaissance — on the user's yes, in a run of its own, never inside a run.

### Blast radius — when the change touches `criticalPaths`, or is a small diff you do not trust

Before cross-review, write down in one sentence the one fact the change is safe because of —
"this call only drops cache entries that are already dead", "no other reader parses this
column". Look for it where grep stops: the source of the library you call at its pinned
version, when things run, data another program reads, a feature flag, code a few hops away.
Then prove it with a script or test that runs the real code and fails loud if the fact is
false, and put the fact, the script and its output in the delivery. A fact you could only
point at or walk through is reported unproven, with the reason. When the script shows the fact
is false, that is a bug: write its failing test and verify again.

### Cross-review — another model reads the verified diff

For M and L work, or anything touching auth, data integrity, concurrency or a public
contract, have the runtime you are **not** review it:

```sh
flowkit review          # picks the runtime you are not, from your session
flowkit review --by codex --fallback claude    # or name both yourself
```

Left alone, the tool reads which runtime is running it and sends the review to the other
one, with yourself as the fallback — that is a fact about this session, where a default
stored in the project would be wrong on the days the work is done from the other runtime.
Name `--by` when you have a reason to; asking for your own family is allowed, and then the
review is always adversarial and reported as same-family.

`--fallback` names yourself: if the other runtime is unavailable (not installed, out of
quota, timed out), a fresh read-only instance of your own model reviews instead, in
**adversarial** stance — it lists every claim the contract and tests make and tries to
break each one. The tool records it as a fallback; report it as a same-model adversarial
review, never as a cross-model one. For high-risk work add `--adversarial` to the
cross-model review too.

It reviews only a verified candidate, read-only, from the contract and the diff — it
never sees your reasoning. Project policy (`review: "required"` or `criticalPaths` in
`flowkit.json`) makes the commit hook wait for it; you cannot waive that.

Each finding is a **claim to reproduce, not a verdict**. For every high or medium finding:
write the failing test its scenario describes. Red → it is real: fix it, `verify`, and
`review` again (a fix is new code nobody else has read), and queue the mistake for the
`guardrail` skill. Cannot make it fail → tell the
user what you tried and why you are dismissing it. Never argue a finding away in prose.
Two or more such findings in one round are reproduced **in parallel**, one subagent per
finding, with the Reproduce brief in [briefs.md](briefs.md); a single one you reproduce
yourself.

The record says when to stop, and you follow it, not your own reading of the findings:

- `converged` (only low findings, or none): **no further round.** Low findings are for your
  judgement — fix the ones worth fixing, mention the rest in the delivery — and a fix to a
  low finding does not by itself call for another review.
- `repeated`: a finding came back unchanged after your fix. Do not loop on it: reproduce
  it with a failing test, or take the disagreement to the user.
- the round that reaches the `reviewRounds` cap (3 unless the project sets it) without
  converging: stop and escalate to the user with what remains.

Rounds cost minutes each; the loop exists to catch defects, not to reach an empty list.

A reviewer that answers badly (malformed findings, no claims examined) is an error to
show the user, not a reason to switch reviewer. Only when no headless reviewer can run at
all, use the `flow-reviewer` agent with the brief in [briefs.md](briefs.md) and say the
review was not recorded.

## 5. Deliver

Report in this order: what changed, the `flowkit verify` summary as printed, what is
not covered, other work you noticed and left alone, and any decision the user still owes. Where the change is easier to see
than to read — a new flow, a moved boundary, a restructured directory — put one
`show-me` view (pseudocode, tree, Mermaid or diff of shape) next to the words; pick the
smallest that makes the point and do not add one when the words already do. Commit only when the user asks; a
hook blocks `git commit` while the active run is unverified or stale, in Claude Code and
in Codex (there, only once the user has trusted the project hook with `/hooks`).

The commit is the durable record of the work — history is where people and agents look
for *why*. Write the subject and the why yourself, in the repository's language and
style: the problem, why this fix, what you ruled out. Then append, unedited, the output of

```sh
flowkit commit-message
```

It adds the contract as recorded before the change, what was executed to verify it, the
review, and trailers a reader can check (`Verified-Tree` equals the commit's tree when you
commit the whole verified work). Follow the repository's rules on attribution; add none
of your own. After delivery: `flowkit close`, then take each queued guardrail through the
`guardrail` skill, one run each, and then the queued promotions (see Memory).

One commit is the default. When the project wants the failing test in its own commit ahead
of the implementation (a TDD rule of its own, say), make both commits after `verify`:
`git add` the test files and commit them with the project's test message, then `git add`
the rest and commit it with the why and the `flowkit commit-message` block — whose
`Verified-Tree` then matches that second commit. The gate lets each through, since what is
staged matches the verified candidate. Never close the run to get a commit past the gate:
closing abandons the verification the commit exists to carry.

A commit that changes how agents work in the repository — `AGENTS.md`, the conventions, a
skill every branch needs — belongs on the branch the others are cut from, not on the
feature branch you happen to be on: it disappears the moment the branch changes, and
nothing says so. When the user wants it on the current branch anyway, say in one line that
it only takes effect there until that branch merges. Write the document itself with the
`writing-for-agents` skill: the wording of a pointer, not its target, decides whether the
next agent reaches the material.

When the user asks to open a pull request, write its body with the `pr` skill: the
summary as the smallest visual that makes the change clear, before/after evidence (the
`flowkit verify` summary counts as execution evidence; a screenshot beats it for visual
work), and **Merge Danger** — whether this is a one-way or two-way door, and the blast
radius. The commit holds the contract and the verification; the PR body holds what a
reviewer needs before reading the diff. Pushing and opening the PR are the user's call.

## Memory — two homes

The repository is the memory every runtime, machine and teammate reads: ADRs, the glossary,
`AGENTS.md`, the checks, the commit history. A memory tool (such as Engram) is one machine's
notebook — a worker on another machine, or the other runtime without the same setup, never
sees it. Facts about the repository end in the repository; the tool keeps what is about this
session and this person: where the work stands, what was tried and failed, the user's
preferences.

If a memory tool is available, saving is part of the steps above, not a closing ritual. A
session can end at any moment; what was not saved by then is lost.

- **Intake:** read the repository first — its ADRs and glossary on the area, and `git log`
  on the paths you will touch, where earlier commits keep their why — then search the
  memory tool, before asking the user anything. Save the product decisions the user just
  made and the size you chose, with the reason.
- **Each verified task (M) or each `verify` that closes a change (S):** save the gotcha or
  decision it produced, if any — the surprising cause, the trade-off, the thing the next
  person would get wrong. Nothing to save is a fine answer; a summary of what you did is not
  what to save.
- **Each cross-review round:** save a confirmed finding and its fix as a gotcha when it
  reveals something non-obvious about the codebase.
- **Delivery:** queue each durable fact the session learned under `## Promotions` in
  `feature.md` (M) or in the delivery (S), with its home:
  - a mistake a check can catch → the `guardrail` queue, never prose;
  - a decision that is hard to reverse, surprising and a real trade-off → an ADR;
  - a domain term → the glossary the repository keeps (`CONTEXT.md`, `GLOSSARY.md`);
  - a new entry point, data flow, dependency or trust boundary, in a repository that already has a
    threat model → that model, in the same pull request as the change (see Security review);
  - a trap in one area → the project's skill for that area, or a path-scoped rule
    (`.claude/rules/`); a trap that crosses areas → `AGENTS.md`;
  - the why of this change → nothing to promote: the commit body already holds it.

  Then save a short session summary — goal, what shipped, what is not covered, next step.

After `flowkit close` and the guardrails, take the promotions as one `docs(…)` commit on the
user's yes, written with `writing-for-agents`, on the branch the others are cut from when it
changes how agents work. Then replace each promoted memory with a pointer to its new home, so
a later search lands there: one fact, one source of truth.

Save durable facts only (decisions with their why, gotchas, conventions), never file lists,
logs or restatements of the contract. The current request and current code always win over
memory. Codex has no memory hook of its own: run the same saves through the memory CLI.
