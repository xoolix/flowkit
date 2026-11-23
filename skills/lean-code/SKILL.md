---
name: lean-code
description: Decision ladder for writing the least code that solves the problem — reuse before writing, platform before dependency, no speculative abstraction. Use before adding a file, dependency, abstraction, option or layer, and when reviewing a diff for over-engineering.
---

# Lean code

The ladder is inspired by Ponytail (https://ponytail.dev, MIT). The wording is this kit's.

Code is a liability you take on to get behaviour. Before writing any, walk the ladder from
the top and stop at the first rung that solves the problem. Say which rung you stopped at
when the choice is not obvious.

1. **Is it needed at all?** Build what the contract asks for. No options, hooks, config
   flags or "while I'm here" generality for a caller that does not exist yet.
2. **Does the codebase already do it?** Search for an existing helper, pattern or module
   and use it, even if you would have written it differently. Two ways to do one thing is
   worse than one imperfect way.
3. **Does the standard library do it?**
4. **Does the platform or framework already in use do it?** Routing, validation, caching,
   retries, migrations — use what the framework ships before building beside it.
5. **Does an installed dependency do it?** A new dependency needs the user's yes, and a
   reason the first four rungs failed.
6. **Is it one expression?** Then write the expression, inline, where it is used.
7. **Only now write new code** — the minimum that passes the test, in the place a reader
   would look for it.

## What lean never removes

Lean is about speculative structure, not about safety. Keep, always: input validation at
trust boundaries, error handling that a caller depends on, authorization checks,
transactional integrity, tests, and anything the contract lists under Unchanged. If
removing something makes the diff smaller and a failure mode larger, it stays.

## Smells to stop at

- An interface, base class or factory with one implementation.
- A parameter or config value with one caller and one value.
- A wrapper whose body is a single call to the thing it wraps.
- A new file for fewer than ~20 lines used from one place.
- A helper "for reuse" that nothing else uses yet.
- Comments explaining what the code does instead of code that says it. The `no-comments` skill
  strips them from every change before it is verified.

When reviewing a diff, apply the same ladder to each added unit and report only what you
can replace with a named, existing alternative — "use `lib/http.retry` instead of this
loop" — never a general "could be simpler".
