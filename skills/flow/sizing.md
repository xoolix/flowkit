# Sizing the work

Size decides how much you write down before coding. Too little and a large change drifts;
too much and nobody reads it. Pick the smallest size whose conditions all hold.

| | S | M | L |
|---|---|---|---|
| Diff | one sentence describes it | several files or behaviours | more than ~400 changed lines, or several PRs |
| Domains | one | one or two | several, or a cross-cutting change |
| Unknowns | none | none that block starting | decisions or research still open |
| Steps | one | two to four tracer-bullet tasks, or progress worth recovering if the session ended now | more than four tasks, tasks that depend on each other in a chain, or several PRs |
| Contract | 2–5 lines in chat | `work/<id>/feature.md` | spec + slices |
| User gate | none — proceed | confirms the contract | confirms the spec, then the slicing |

Move **up** one size when the change touches auth/permissions, payments, data migration,
a public API or integration contract, concurrency, or anything hard to roll back.
Move up when you are unsure. Never move down to save time.

The review tells you afterwards whether the size was right: when a cross-review round
returns findings spread over several files in different domains, and the next round
finds new ones again, the change was L and should have been sliced. Say so in the
delivery, and size the next piece of that work accordingly.

## S — contract in chat, recorded in the run

Show it in chat and put the same text in the run config as `contractText`, so it reaches
the commit instead of dying with the session. No file in the repository.

```
Change: <one sentence>
Proves it: <the test or check that goes red then green>
Unchanged: <what must keep working>
```

## M — `work/<id>/feature.md`

One document: the contract, the tasks and their evidence, the decisions. No separate plan,
task list or decision log. Target one screen; if it needs more, it is probably L.

The shape follows Matt Pocock's agent brief (`triage/AGENT-BRIEF.md`, MIT); keeping tasks,
evidence and the next step in the same document follows gentle-ai's ODD.

```markdown
# <Title>

**Category:** bug | enhancement | refactor
**Why:** one or two sentences — the problem, not the solution.

## Current
<what happens now: the broken behaviour for a bug, the status quo for an enhancement>

## Desired
- B1: <observable behaviour at a named public interface, with a concrete example value>
- B2: ...

## Unchanged
- <behaviour or contract that must not move>

## Out of scope
- <what a reader might assume is included and is not>

## Seams under test
- <public interface(s) the tests will exercise — types, signatures, config shapes>

## Design
- <a decision you can see coming: reuse X vs build Y, where the state lives, which boundary
  moves — with its reason; a `show-me` diff of the tree or flow when it has a shape>

## Tasks
- [ ] T1 — <one behaviour, through every layer it needs> · seam: <which> · proves: B1 · evidence: —
- [ ] T2 — <next behaviour> · seam: <which> · proves: B2 · blocked_by: T1 · evidence: —

**Next:** <what to do first if this session ended right now>

## Decisions
- <decision made while implementing> — <reason>
```

Rules that keep it worth reading:

- **Durable, not precise.** In Current, Desired and Seams name behaviours, types and
  signatures — never file paths or line numbers; they go stale before the work ends.
- **Behavioural, not procedural.** Say what the system should do, not which edits to make.
- **Every behaviour is independently checkable** and has a number (B1, B2…) so tests,
  tasks, review findings and the delivery report can point at it.
- **A task is a tracer bullet**: one behaviour, through every layer it needs, demonstrable
  on its own, with its seam and its proof named before the work starts. "Identity and
  welcome" then "conversation and controls" are layers, not tasks. A prefactor that makes
  the rest easy is a task and goes first. Declare `blocked_by` only for a real dependency.
- **Regressions, typecheck and review are not a task.** `flowkit verify` runs them at the
  end for every task; a trailing "regressions and visual review" task is padding, and
  three tasks where two are the work and one is verification is not a breakdown.
- **Design comes before Tasks and is shown for the yes.** Up to three anticipated decisions
  with their reasons. Decisions that only appear while implementing go under Decisions as
  they come up — many of those is a sign the design step was skipped.
- **A task is checked only after you observed its proof**, and the proof is written beside
  it: the test name, or the `flowkit verify` line and time. "Done" without evidence stays
  unchecked. Update **Next** whenever you stop — it is what makes the work resumable.
- **More than four tasks, or a chain of dependent tasks, is L.** Do not squeeze it into one
  document and one PR: use the `slicing` skill and give each slice its own run.
- **Decisions** is for choices a future reader would question. Promote one to `docs/adr/`
  (a single paragraph is enough) only when it is hard to reverse, surprising without
  context, *and* the result of a real trade-off. Most work has none.
- For a bug, Current is the broken behaviour and Desired the fixed one; keep Unchanged.

## L — spec, then slices

Write `work/<id>/spec.md`: the M template plus **Open questions** (each with your
recommended answer) and **Risks**. Use the `grilling` skill if the user wants the design
stress-tested. When the user confirms the spec, use the `slicing` skill. Each slice is
then an S or M run of its own — its own `flowkit` run, its own verification, its own PR.
