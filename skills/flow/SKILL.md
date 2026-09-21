---
name: flow
description: Take a coding request from intake to verified delivery in this session — contract sized to the work, test-first implementation, deterministic verification with flowkit. Use for any feature, fix or refactor the user asks you to build.
argument-hint: "[what to build or fix]"
---

# Flow

You do the work in this session, with the context you already have. Nothing here is a
phase to hand to another agent. The only thing you may not do yourself is decide that
the work is verified: `flowkit verify` decides that, from what it executes.

## 1. Intake — size the work, then write only the contract that size needs

Read the code the request touches before asking anything. Ask the user only product
decisions you cannot settle from the code; look facts up yourself.

Pick the size from [sizing.md](sizing.md) and say which one you picked and why, in one line:

- **S** — you could describe the diff in one sentence. Contract: 2–5 lines in chat. No file.
- **M** — several files or behaviours, one reviewable PR. Contract: `work/<id>/feature.md`,
  short enough that the user actually reads it. Get a yes before implementing.
- **L** — more than one PR's worth, or unknowns that need deciding. Write the spec, then
  slice it with the `slicing` skill. Each slice then runs through this flow as S or M.

A contract states observable behaviour at a public interface, what must stay unchanged,
and what is out of scope. For a bug use Current / Expected / Unchanged. No Given/When/Then
ceremony, no restating the request, nothing a reader would skip.

## 2. Start the run — before touching code

Write the run config to a temp file and start. This records the working tree as the
baseline every later claim is checked against. See [verify.md](verify.md) for the fields.

```sh
node .flowkit/bin/flowkit start <id> --config <file.json>
```

`tests` lists the test files you will add or change; `testCmd` is the project's real
command that runs them; `scope` is where you expect to make changes. If the work grows,
close the run and start a new one with the wider scope — say so to the user; do not
quietly widen it.

## 3. Implement

- Use the `tdd` skill: one behaviour → one failing test → minimal code, at a public seam.
  Expected values come from the contract, never from the code under test.
- Use the `lean-code` skill before adding any abstraction, dependency or file.
- Use `diagnosing-bugs` the moment a fix does not work first time; do not guess twice.
- Stay in this session. Delegate only per [briefs.md](briefs.md): a wide search whose
  output would flood your context, a fresh-eyes review of the diff, or a slice that is
  truly independent. Always send the brief format from that file — a subagent starts
  with none of your context.

## 4. Verify — evidence, not assertion

```sh
node .flowkit/bin/flowkit verify
```

It replays your tests against the baseline (they must fail there), runs them on your
candidate (they must pass), checks every changed file against the scope, runs the
project regressions, and confirms no command rewrote the project. Exit 0 is the only
thing that means verified.

- A failure is information: fix the cause and verify again. Never edit the config, the
  tests or the scope to make a failure go away, and never report success without exit 0.
- `?` on the red step means the baseline failed to *load* rather than failing an
  assertion. That is fine only when the change introduces the missing module; otherwise
  your test does not exercise the behaviour yet.
- `tests: []` is legitimate for refactors and config work. Say plainly that nothing
  proved red-before-green.

### Cross-review — another model reads the verified diff

For M and L work, or anything touching auth, data integrity, concurrency or a public
contract, have the runtime you are **not** review it:

```sh
node .flowkit/bin/flowkit review --by codex --fallback claude    # you are Claude
node .flowkit/bin/flowkit review --by claude --fallback codex    # you are Codex
```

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
`review` again (a fix is new code nobody else has read). Cannot make it fail → tell the
user what you tried and why you are dismissing it. Never argue a finding away in prose.

A reviewer that answers badly (malformed findings, no claims examined) is an error to
show the user, not a reason to switch reviewer. Only when no headless reviewer can run at
all, use the `flow-reviewer` agent with the brief in [briefs.md](briefs.md) and say the
review was not recorded.

## 5. Deliver

Report in this order: what changed, the `flowkit verify` summary as printed, what is
not covered, and any decision the user still owes. Commit only when the user asks; a
hook blocks `git commit` while the active run is unverified or stale. After delivery:
`node .flowkit/bin/flowkit close`.

If a memory tool (such as Engram) is available: search it during intake for prior
decisions on this area, and at delivery save only durable decisions and gotchas — not
summaries, file lists or logs. The current request and current code always win over memory.
