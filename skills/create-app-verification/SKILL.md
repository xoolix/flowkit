---
name: create-app-verification
description: Generate a project-local drive-<app> skill that launches the real app, drives it the way a user does on every device profile, and leaves evidence — any language, framework or platform. Use when a change touches what a user sees and the project has no scripted way to drive its app, or when asked for one.
---

# Create an app verification skill

> Adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack)'s
> `create-verification-skill`, © 2026 Lauren Tan, MIT — see `third-party/pstack.LICENSE` in the
> kit. The method and the feature-map shape are theirs. The targets, the device profiles and the
> evidence location are this kit's.

A project needs a scripted way to drive the real app and prove behaviour: launch it, exercise a
feature the way a user would, and capture evidence. This skill generates that as a project-local
skill, `drive-<app>`, tailored to the repository. Write it for the next agent, not for a human: it
will be read cold, mid-task, by an agent that has never seen the app.

What `drive-<app>` produces is **evidence**. `flowkit verify` still gives the verdict; the name
keeps the two apart.

## 1. Interview the repository, not the user

Answer these from the codebase; ask the user only what you cannot observe:

- **Surface:** what a user touches — a web UI, a CLI or TUI, a desktop or mobile app, an API. A
  repository can have several: pick the primary one, generate `drive-<app>` for it, and name the
  rest.
- **Run:** how the app starts locally. Prefer the repository's own dev command (package scripts,
  Makefile, README). Note ports, env vars, seed data and auth.
- **Targets:** where else it runs that a user reaches — a staging URL, a preview deployment per
  branch — and how an agent gets past its auth there (a test account, a deployment-protection
  bypass). The secret itself stays in the environment; the skill names the variable.
- **Drive:** how an agent can drive it programmatically. The repository's own harness first —
  Playwright or Cypress specs, expect scripts, PTY helpers, endpoints a `curl` can reach. Only then
  a generic recipe: the runtime's browser tool (Claude in Chrome) for a web UI, a tmux or PTY
  session for a CLI or TUI, plain HTTP for a service.
- **Observe:** what evidence can be captured — screenshots, accessibility snapshots, terminal
  transcripts, response bodies, logs, exit codes, database state.
- **Isolate:** whether two instances can run side by side (ports, data dirs, browser profiles). If
  not, the generated skill says so: refusing to drive a shared instance beats corrupting the
  user's session.

If the checkout does not build or start as it is, fix that first or report it precisely: a skill
written against a broken base teaches wrong steps. When an irrelevant missing asset blocks
startup, the generated skill may create it, marked as verification scaffolding, and remove it in
cleanup.

## 2. Generate the skill

Write the skill in `.agents/skills/drive-<app>/`, where Codex reads it; `flowkit init` bridges it
to Claude Code. Give its `SKILL.md` frontmatter — `name: drive-<app>` and a `description` that names the app, its surface and when to
reach for it — and these sections, each grounded in what the interview found, with no placeholder
left:

- **Launch.** The exact command that starts the app for verification, and how to tell it is
  ready. Ready means usable, not merely answering: a health check can pass while migrations or
  seed scripts still run. Launch reaches a usable state from an empty data dir. Include
  teardown. For a short-lived CLI there is no server: launch means build once, then start each
  drive in its own isolated session.
- **Targets.** `local` is what Launch starts. Each other target is a URL and how to authenticate
  there. On a shared target such as staging, every journey is read-only unless its feature file
  says a mutation is safe there and how it is undone.
- **Doctor.** One read-only check that answers "is this instance worth driving?" — process up,
  the right build, the port owned by this run, auth valid. Run it first, and again whenever
  anything looks off.
- **Drive.** The harness recipe with real selectors and commands from this repository. Prefer
  stable handles — ARIA roles and accessible names, data attributes, route paths, prompt strings
  — over coordinates and tab order.
- **Profiles.** Every journey runs on each profile, unless the project lists its own:
  `desktop` 1440×900, `tablet` 1024×768, `mobile` 390×844, and `mobile-slow-3g` (mobile with the
  network throttled to slow 3G). Say how the harness applies each one. A profile the harness
  cannot apply is reported as unreached, with the reason; it is never skipped in silence.
  Resizing a window is not a mobile device — user agent, touch and pixel ratio stay desktop — and
  Claude in Chrome cannot throttle the network: `mobile-slow-3g` needs Playwright or another CDP
  client (`Network.emulateNetworkConditions`).
- **Evidence.** What to capture and where: `work/<run>/evidence/<feature>/<profile>/`. The proof
  standards: drive the real user path, not internal setters or test-only endpoints; capture the
  action and the resulting state, not only the final screen; check side effects (rows written,
  messages sent) beside what is visible; mock only where a production boundary already isolates
  the external system. When the safe path is a dry run or test mode, observe what it skips rather
  than trusting its name.
- **Cleanup.** How to tear down what the run started. Kill what you started, never by process
  name. Cleanup removes instances and scratch state, never the evidence.
- **Helpers.** Any script the skill ships is executable and its invocation is shown in the skill
  body. A helper the reader has to reverse-engineer is not a helper.

## 3. Seed the feature map

Create `.agents/skills/drive-<app>/features/README.md` plus one file per user-facing feature you
can identify — the top three to five to start, from routes, commands, menus or docs. Follow the
shape of [the example map](references/feature-map-example/README.md): a README index with the
baseline preconditions, the driving conventions and the proof rules, then one file per feature
with exactly four sections — `Sub-features`, `How to get to it (user POV)`,
`Driving it with <harness>`, and `Gotchas`.

When the seed data lacks a precondition a journey needs, the journey reports a failure and the
reason goes in that feature's `Gotchas`. Never weaken a journey to make it pass. A proof that
drives one convenient entry point is incomplete when the map lists others.

## 4. Prove the generated skill before offering it

Run its own instructions end to end once: launch, doctor, drive one mapped feature on every
profile, capture evidence, clean up — then confirm the evidence is still at its location. A
cleanup that eats the proof fails this step. Fix what fails, and run the generated cleanup after
every failed attempt too, so broken attempts do not strand processes and ports. A generated skill
that was never run is a draft, not a deliverable.

If you proved it against a stand-in — a local stack instead of staging — list every step the
stand-in did that the real target will not. Those stay unverified until a run on that target
covers them.

## 5. Offer it

Show the user the skill, the feature map, and the evidence from step 4. On the user's yes, commit
the skill on its own — it is the team's from then on, and their teammates' agents read it too.
Point at `maintain-app-verification` for keeping the map honest as the app changes.
