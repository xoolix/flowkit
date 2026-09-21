# Sizing the work

Size decides how much you write down before coding. Too little and a large change drifts;
too much and nobody reads it. Pick the smallest size whose conditions all hold.

| | S | M | L |
|---|---|---|---|
| Diff | one sentence describes it | several files or behaviours | more than ~400 changed lines, or several PRs |
| Domains | one | one or two | several, or a cross-cutting change |
| Unknowns | none | none that block starting | decisions or research still open |
| Contract | 2–5 lines in chat | `work/<id>/feature.md` | spec + slices |
| User gate | none — proceed | confirms the contract | confirms the spec, then the slicing |

Move **up** one size when the change touches auth/permissions, payments, data migration,
a public API or integration contract, concurrency, or anything hard to roll back.
Move up when you are unsure. Never move down to save time.

## S — contract in chat

```
Change: <one sentence>
Proves it: <the test or check that goes red then green>
Unchanged: <what must keep working>
```

## M — `work/<id>/feature.md`

Target one screen. If it needs more, it is probably L.

```markdown
# <Title>

**Why**: one or two sentences — the problem, not the solution.

## Behaviour
- B1: <observable behaviour at a named public interface, with a concrete example value>
- B2: ...

## Unchanged
- <behaviour or contract that must not move>

## Out of scope
- <what a reader might assume is included and is not>

## Seams under test
- <public interface(s) the tests will exercise>
```

For a bug, replace Behaviour with **Current** / **Expected** and keep **Unchanged**.
Number behaviours (B1, B2…) so tests, review findings and the delivery report can point
at them. Decisions made along the way go in a `## Decisions` list at the bottom — one
line each, with the reason. There is no separate plan, tasks or decisions file.

## L — spec, then slices

Write `work/<id>/spec.md`: the M template plus **Open questions** (each with your
recommended answer) and **Risks**. Use the `grilling` skill if the user wants the design
stress-tested. When the user confirms the spec, use the `slicing` skill. Each slice is
then an S or M run of its own — its own `flowkit` run, its own verification, its own PR.
