<!-- flowkit:start -->
## Building and fixing code

For any feature, fix or refactor, follow the `flow` skill (`.claude/skills/flow`,
`.agents/skills/flow`): size the work, start a run, implement test-first, and let
`node .flowkit/bin/flowkit verify` decide whether it is verified. Never claim work is
verified without its exit 0, and do not commit while the active run is unverified.
<!-- flowkit:end -->
