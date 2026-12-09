---
name: maintain-app-verification
description: Keep a project's drive-<app> skill and its feature map honest — read-only source readers per feature, one live pass driving every feature on every profile, at most one commit of proven corrections. Use when the app changed under its drive-<app> skill, a journey failed for a reason the map does not mention, or when asked to audit it.
---

# Maintain an app verification skill

> Adapted from [pstack](https://github.com/cursor/plugins/tree/main/pstack)'s
> `maintain-verification-skill`, © 2026 Lauren Tan, MIT — see `third-party/pstack.LICENSE` in the
> kit.

A feature map rots the moment the app changes. This is the upkeep loop for a `drive-<app>` skill
made by `create-app-verification`, or any project skill with launch and drive sections and a
feature map. The unit of rigour is the feature, not every sentence: every feature gets source
coverage and a live drive.

## Outcomes

Pick one, and say which:

- **clean** — every feature got source and live coverage; nothing worth changing.
- **changed** — one commit of proven corrections to the skill, offered to the user.
- **blocked** — coverage could not finish, or a proven fix could not land safely. Say exactly
  what blocked it.

## Edit scope

Edit only the skill's own directory: its `SKILL.md`, `features/`, and the helper scripts it owns.
Never edit product code in this pass. A behaviour the map describes that the app no longer has is
either drift — fix the map — or a product regression — report it to the user, and never document
it away.

## Pass

0. **Locate the target.** The project skill whose body has launch and drive sections and a
   feature map, usually `.agents/skills/drive-*/`. Several → ask which. None → stop and point at
   `create-app-verification` instead of inventing one.
1. **Index hygiene.** Read the map's README and list its sibling files. Fix missing, extra,
   duplicate or dead entries.
2. **Source wave.** One read-only subagent per feature file, launched together. Each explains from
   source how the feature works for a user, flags likely drift with `file:line` citations, and
   returns one live recipe. They never drive the app and never edit files. Brief them per the
   flow's `briefs.md`.
3. **Reconcile.** Every feature file has a returned summary. Merge overlapping recipes into as few
   app states as practical. Spot-check cited drift; do not re-prove clean claims. Sweep recent
   commits for user-facing surfaces the map lacks, and require a concrete source path before
   calling one missing.
4. **Live pass.** Required even when the source looks clean. You drive, alone, following the
   skill's own launch model, and exercise every feature at least once on every profile the skill
   lists. Hold three invariants whatever fails:
   - Never drive an instance you have not checked since it last surprised you: doctor before
     the first drive, after any failed drive, and on each fresh session. Where doctor cannot see
     the failure — a wedged UI on a healthy process — reset to a known state or relaunch.
   - Evidence captured so far survives every cleanup, checked at its location, not assumed.
   - Nothing a drive started outlives its usefulness, whether the session is stuck, exited or
     shared — for a shared instance, clean the residue, not the instance.

   A doctor failure caused by drift in the skill is drift: fix it within the edit scope and retry
   once before calling the pass blocked. A feature that cannot be reached is unreached only with
   the concrete prerequisite (auth, entitlement, platform, external state) and the route tried;
   if the map omits that prerequisite, that is drift too. A harness fix is driven live again
   before it lands.
5. **Triage.** A wrong or missing description of what the user sees → drift, fix it. Working
   behaviour the harness cannot drive → a harness gap, fix it, with the helper rule of
   `create-app-verification`. Behaviour that is actually broken → a product bug: report it to the
   user, keep it out of this commit.
6. **Land or stop.** For changed: re-read every changed file, then offer the corrections as
   one commit, made on the user's yes. For clean or blocked: no commit; report the outcome and the
   coverage honestly.

Keep the run notes — features covered, unreached prerequisites, confirmed drift, outcome — under
`work/<run>/`, outside the commit.
