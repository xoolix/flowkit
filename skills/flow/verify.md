# flowkit run config

`flowkit start <id> --config <file>` takes a JSON file. Project-wide defaults live in
`flowkit.json` at the repository root; the run config only adds what is specific to this
piece of work and overrides defaults key by key.

```json
{
  "tests": ["tests/cart/discount.test.ts"],
  "testCmd": ["npx", "vitest", "run", "tests/cart/discount.test.ts"],
  "scope": ["src/cart/", "tests/cart/", "docs/cart.md"],
  "regress": [["npm", "test"], ["npm", "run", "typecheck"]],
  "deps": ["node_modules"],
  "timeoutMs": 600000
}
```

| Key | Meaning |
|---|---|
| `testCmd` | **Required.** The project's real command, as an argv array (no shell). It must run the tests in `tests` and exit non-zero when they fail. Use the project's own runner — `./mvnw -q test -Dtest=CartTest`, `go test ./cart/...`, `uv run pytest tests/test_cart.py`, `cargo test cart`. |
| `tests` | Test files (or directories) you will add or change. They are copied onto the baseline for the red replay. `[]` for work with no new tests: verification still runs, and reports that red-before-green was not proven. |
| `scope` | Where changes are allowed: exact paths, `dir/` prefixes, or globs (`*`, `**`, `?`). `tests` are always in scope. Omit to skip the scope check. |
| `regress` | Commands that must pass on the candidate — the full suite, typecheck, lint in check mode. They run only after the change's own tests pass. Usually a project default. |
| `deps` | Ignored dependency directories to link into the replay. A bare name matches at any depth, so a workspace's per-package `node_modules` are all linked; a path with `/` matches exactly. Default: `node_modules`, `.venv`, `venv`, `vendor`. Add any other ignored file or directory the tests need to run. Never list build output (`target/`, `dist/`, `build/`): it contains the candidate's code and would fake a pass on the baseline. |
| `timeoutMs` | Per command. Default 10 minutes. |
| `contractText` | The S contract, verbatim (Change / Proves it / Unchanged). Recorded at `start`, before the code exists, and carried into the commit by `flowkit commit-message`. |
| `contract` | Path to the contract (`work/<id>/feature.md`). Handed to the cross-reviewer; for S work, write the 3-line contract to a file if the change is risky enough to review. |
| `reviewer` | `codex` or `claude`: who reviews when `--by` is omitted and the session's runtime cannot be detected. A detected runtime always sends the review to the other one. |
| `reviewerFallback` | Default for `--fallback`: who reviews, adversarially, when the reviewer is unavailable. Ignored when it equals the chosen reviewer, so one project config serves both runtimes. |
| `review` | `"required"` makes the commit gate wait for a cross-review of the exact candidate being shipped. Project policy: a run can add it, never remove it. |
| `criticalPaths` | Paths, `dir/` prefixes or globs. A change touching one requires a cross-review, same as above. Project and run lists are merged. |
| `projectSkills` | The project's own skills routed to paths: `[{"use": "react-rules", "when": ["ui/", "*.tsx"]}]`. Printed when a run starts; `verify` names the ones that cover the changed files. Informational — it cannot know whether a skill was read — but it puts the right name in front of the agent at the right moment. Usually a project default. |
| `reviewRounds` | Cap on review rounds per run; 3 when unset. The round that reaches it without converging tells the author to stop and escalate instead of reviewing again. |
| `reviewTimeoutMs` | Default 10 minutes. The transcript is kept even when the reviewer is killed. |
| `reviewModel` | The model each reviewer runs on, keyed by runtime: `{"claude": "opus", "codex": "gpt-5.5"}` — a name for one CLI means nothing to the other. Unset leaves it to the CLI's default, and the record says so. |
| `reviewEffort` | The effort each reviewer runs at, keyed the same way: `{"claude": "high", "codex": "medium"}`. An adversarial review (including a fallback or same-family one) or a change touching `criticalPaths` runs at `high` at least: unset or lower is raised, `xhigh`/`max` stay. |

RED is established causally: the tests must fail on the baseline **and** pass on the
candidate when both are materialized the same way outside the project. If that control
fails while the workspace is green, the replay is missing something the tests need —
verification fails with "replay environment" and the control's output; fix `deps`, never
the tests.

The verdict also carries `comments`: every comment line the change adds in a code file, as
`{file, line, text}`, printed under the summary. It never changes the verdict; it shows what
`no-comments` still has to keep or remove. A file Git could not diff goes in
`commentsUnscanned`, and the summary says the scan is incomplete.

Commands must only observe the project: a command that rewrites tracked or untracked
(non-ignored) files fails verification. Use formatters and linters in check mode, and keep
generated output in ignored directories.

## Other commands

- `flowkit review --by codex|claude [--fallback <runtime>] [--adversarial]` — the other
  runtime reviews the verified diff, read-only. `--adversarial` makes the reviewer attack
  every claim instead of reading for conformance, and requires it to list the claims it
  examined. `--fallback` runs only when the first reviewer cannot run at all, always
  adversarially, and the record says so. Each round is numbered; the record carries
  `converged` (no high/medium findings), `repeated` (findings unchanged since the previous
  round) and the cap, and every round is kept in `reviews.jsonl`. Exit 0 with findings on stdout; non-zero when the reviewer is unavailable or
  its answer is malformed — never an empty pass. Findings are stored against the candidate
  they were made about.
- `flowkit commit-message` — the block to append to a commit message: the contract as
  recorded, what was executed, the review, and the trailers `Flowkit-Run`, `Verified-Tree`
  and `Reviewed-by-Model` (`claude/opus (adversarial, effort high)`, `claude/default (…)` when the
  model was not pinned). Only for a candidate that is verified as it stands.
- `flowkit skills` — what the kit ships and the state of each skill in this project.
- `flowkit status` — attempts so far, time spent verifying, whether the last verdict still
  matches the working tree.
- `flowkit gate` — exit 2 when the active run is unverified or stale. The commit hook calls it.
- `flowkit close` — end the run. Evidence is kept under Git's `flowkit/` directory.

Evidence for each run — config, verdict, per-command logs and a history line per attempt —
lives under `git rev-parse --git-path flowkit`. It is written by the tool, never by you.
