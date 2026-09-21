---
name: slicing
description: Break a spec or large change into vertical slices that each ship as one reviewable PR, with explicit blocking edges, published as local files or tracker issues. Use when work is sized L, a diff would pass ~400 lines, or the user asks to split work into PRs, issues or tickets.
---

# Slicing

Adapted from Matt Pocock's `to-tickets` skill (MIT — see `third-party/` in the kit).

A slice is a **tracer bullet**: a narrow but complete path through every layer the
behaviour needs — schema, logic, API, UI, tests — that can be verified and merged on its
own. Layer-by-layer slices ("all the models", "all the endpoints") are not slices: nothing
works until the last one lands, and no one can review them against behaviour.

## Rules

- Each slice delivers one end-to-end behaviour from the spec and names it (B1, B2…).
- Each slice fits one reviewable PR — aim under ~400 changed lines — and one working session.
- Anything that makes later slices easier (a prefactor, an extracted seam) is its own slice
  and goes first. Make the change easy, then make the easy change.
- Every slice lists what **blocks** it. No blockers means it can start now. Only real
  dependencies count: "shares an interface that slice 2 defines", not "feels later".
- **Wide refactors are the exception.** A mechanical change whose blast radius spans the
  codebase (rename a column, retype a shared symbol) cannot land as one green vertical
  slice. Sequence it expand → migrate in batches → contract: add the new form beside the
  old, move call sites per package with CI green after each batch, then delete the old
  form in a final slice blocked by every batch.

## Process

1. Work from the confirmed spec and what you already know of the code. Use the project's
   own vocabulary in titles.
2. Draft the slices. For each: title, the behaviour it delivers, blocked-by, and how it
   will be verified (the test seam and the command).
3. Show the user the numbered list and ask three things: is the granularity right, are the
   blocking edges right, should any merge or split. Iterate until they approve. This is a
   decision for the user — do not publish before a yes.
4. Publish where the project keeps its work:
   - **Issue tracker** (when `gh` or a tracker tool is configured and the user wants issues):
     one issue per slice, created blockers-first so edges can reference real numbers.
   - **Local files** otherwise: `work/<id>/slices/<NN>-<slug>.md`, numbered in dependency
     order, one slice per file.
5. Work the **frontier**: any slice whose blockers are all done. Each one is a normal
   `flow` run, sized S or M, with its own `flowkit` run id (`<id>-<NN>`), its own
   verification and its own PR. Stack PRs only when a slice's blocker has not merged yet.

## Slice template

```markdown
# <NN> — <Title>

**Delivers:** <the end-to-end behaviour, from the user's side — B-ids from the spec>

**Blocked by:** <slice numbers, or "None — can start now">

**Verified by:** <public seam under test and the command that runs it>

- [ ] <acceptance line — observable, checkable>
- [ ] <acceptance line>
```

Keep file paths and code out of slices; they go stale before the slice starts. The
exception is a snippet that *is* the decision — a schema, a type shape, a state machine.
